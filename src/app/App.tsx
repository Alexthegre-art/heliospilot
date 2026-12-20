import { lazy, Suspense, useEffect, useState } from 'react'
import { CalendarClock, ChartNoAxesCombined, Cloud, CloudMoon, CloudSun, House, MapPin, Moon, Settings2, Sun } from 'lucide-react'
import { dayKey, weatherAt } from '../core'
import { copy, number } from '../localization/app'
import { OPEN_METEO_URL } from '../weather'
import Home from '../screens/Home'
import type { Screen } from './types'
import { useSimulation } from './useSimulation'
import { useControllerReading } from './useControllerReading'

const Onboarding = lazy(() => import('../screens/Onboarding'))
const Forecast = lazy(() => import('../screens/Forecast'))
const Projection = lazy(() => import('../screens/Projection'))
const Schedule = lazy(() => import('../screens/Schedule'))
const Insights = lazy(() => import('../screens/Insights'))
const Settings = lazy(() => import('../screens/Settings'))
const Lab = lazy(() => import('../screens/SimulationLab'))
const TabBar = lazy(async () => ({ default: (await import('glisse')).TabBar }))

const tabs = [
  { id: 'home', icon: House }, { id: 'forecast', icon: CloudSun }, { id: 'projection', icon: ChartNoAxesCombined },
  { id: 'schedule', icon: CalendarClock },
  { id: 'settings', icon: Settings2 },
] as const

interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function readScreen(): Screen {
  const target = location.hash.slice(1)
  if (target === 'insights') return 'settings'
  if (target === 'lab' || target === 'history' || target === 'comparison') return target
  return tabs.find((entry) => entry.id === target)?.id ?? 'home'
}

export default function App() {
  const { reading: controllerReading, monitored } = useControllerReading()
  const model = useSimulation(monitored)
  const [screen, setScreen] = useState(readScreen)
  const [installer, setInstaller] = useState<InstallEvent | null>(null)
  const t = copy[model.language]
  const { theme, transparency, contrast, language } = model

  useEffect(() => {
    const root = document.documentElement
    root.lang = language
    root.dataset.theme = theme
    root.dataset.reduceTransparency = String(transparency)
    root.dataset.contrast = String(contrast)
    const appearance = matchMedia('(prefers-color-scheme: dark)')
    const syncBrowserColor = () => document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', getComputedStyle(root).getPropertyValue('--canvas').trim(),
    )
    syncBrowserColor()
    appearance.addEventListener('change', syncBrowserColor)
    return () => appearance.removeEventListener('change', syncBrowserColor)
  }, [theme, transparency, contrast, language])

  useEffect(() => {
    const change = () => {
      setScreen(readScreen())
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
    const beforeInstall = (event: Event) => {
      event.preventDefault()
      setInstaller(event as InstallEvent)
    }
    const installed = () => setInstaller(null)
    window.addEventListener('hashchange', change)
    window.addEventListener('beforeinstallprompt', beforeInstall)
    window.addEventListener('appinstalled', installed)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('beforeinstallprompt', beforeInstall)
      window.removeEventListener('appinstalled', installed)
    }
  }, [])

  const navigate = (next: Screen) => { location.hash = next }
  const install = () => {
    if (installer) void installer.prompt().finally(() => setInstaller(null))
  }
  const props = { ...model, navigate, install, installAvailable: installer !== null, controllerReading: controllerReading ?? null }
  const boxState = controllerReading === undefined ? 'checking' : controllerReading === null ? 'offline' : 'online'
  const boxStatus = language === 'el'
    ? { checking: 'Έλεγχος box…', offline: 'Box εκτός σύνδεσης', online: 'Box συνδεδεμένο' }[boxState]
    : { checking: 'Checking box…', offline: 'Box offline', online: 'Box connected' }[boxState]
  const ScreenComponent = { home: Home, forecast: Forecast, projection: Projection, schedule: Schedule,
    history: Insights, comparison: Insights, settings: Settings, lab: Lab }[screen]
  const showProjection = model.liveHousehold && model.canShareSetup
  const visibleTabs = showProjection ? tabs : tabs.filter(tab => tab.id !== 'projection')
  const locationName = language === 'el' && model.config.location.name === 'Athens' ? 'Αθήνα' : model.config.location.name
  const displayAt = model.liveHousehold ? Date.now() : model.state.at
  const showWeather = !model.liveHousehold || (model.forecast.source !== 'demo' && !model.weatherOverride)
  const weather = weatherAt(model.forecast.hours, displayAt)
  const day = dayKey(displayAt, model.config.location.timeZone)
  const daylight = model.forecast.days.find(({ date }) => date === day)
  const night = !!daylight && ((daylight.sunrise !== null && displayAt < daylight.sunrise)
    || (daylight.sunset !== null && displayAt >= daylight.sunset))
  const WeatherIcon = weather.cloudCoverPct > 80 ? Cloud : night
    ? weather.cloudCoverPct > 35 ? CloudMoon : Moon : weather.cloudCoverPct > 35 ? CloudSun : Sun
  const loading = <div className="app-loading" role="status"><span />{t.loading}</div>
  return (
    <div className={`app-shell ${model.onboarded ? 'is-onboarded' : ''}`}>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>{t.skip}</a>
      <header className="app-header">
        <div className="app-header-inner">
          <div className="header-identity">
            <a className="brand" href="#home" aria-label="HelioPilot">
              <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="42" height="42" />
              <span>HelioPilot</span>
            </a>
            <span className="box-connection" data-state={model.liveHousehold ? boxState : 'simulation'} role="status">
              {model.liveHousehold ? boxStatus : language === 'el' ? 'Προσομοίωση' : 'Simulation'}
            </span>
          </div>
          {model.onboarded && <>
            <div className="header-local" aria-label={t.location}><MapPin size={16} aria-hidden="true" /><span>{locationName}</span></div>
            {showWeather && <div className="header-weather">
              <button type="button" className="weather-pill" onClick={() => navigate('forecast')} aria-label={`${t.outdoor} ${number(language, weather.temperatureC, 1)}°C. ${t.forecastLink}`}>
                <WeatherIcon size={18} data-night={night} aria-hidden="true" /><strong>{number(language, weather.temperatureC, 1)}°</strong>
              </button>
              {model.weatherOverride && <span className="weather-credit">{t.manualWeather}</span>}
              {model.forecast.source !== 'demo'
                ? <a className="weather-credit" href={OPEN_METEO_URL} target="_blank" rel="noreferrer">Open-Meteo</a>
                : !model.weatherOverride && <span className="weather-credit">{t.demoWeather}</span>}
            </div>}
          </>}
        </div>
      </header>
      <main className="app-content" id="main-content" tabIndex={-1}>
        {(model.storageError || (!model.liveHousehold && model.simulationError)) && <div className="app-notice" role="status">
          {!model.liveHousehold && model.simulationError ? t.error : t.offlineStore}
        </div>}
        {!model.hydrated ? loading : <Suspense fallback={loading}>
          {model.onboarded ? <div key={screen} className="screen-enter"><ScreenComponent {...props} /></div> : <Onboarding {...model} />}
        </Suspense>}
      </main>
      {model.onboarded && <Suspense fallback={null}><TabBar
        className="app-navigation" aria-label={t.navigation}
        value={screen === 'lab' || screen === 'history' ? 'settings'
          : screen === 'comparison' || screen === 'projection' && !showProjection ? 'home' : screen}
        items={visibleTabs.map(({ id, icon: Icon }) => ({
          value: id, href: `#${id}`, label: t[id], icon: <Icon size={20} strokeWidth={2} aria-hidden="true" />,
        }))}
        onValueChange={(id) => {
          const item = visibleTabs.find((entry) => entry.id === id)
          if (item) navigate(item.id)
        }}
      /></Suspense>}
    </div>
  )
}

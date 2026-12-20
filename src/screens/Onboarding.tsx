import { useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarClock, Globe2, Play, Thermometer } from 'lucide-react'
import type { Config, SimulationState } from '../core/types'
import type { Language, Preferences } from '../app/types'
import { FlowPanel } from '../components/FlowPanel'
import { HardwarePicker } from '../components/HardwarePicker'
import { TemperatureWindowFields } from '../components/TemperatureWindowFields'
import { applyHardwareProfile } from '../hardware'
import { copy } from '../localization/app'
import { NumberField, Toggle } from './secondaryUI'
import { localized } from './secondaryText'
import './secondary.css'

export default function Onboarding({ config, state, language, setConfig, setPreferences, finishOnboarding }: {
  config: Config; state: SimulationState; language: Language; setConfig: (config: Config) => void
  setPreferences: (preferences: Partial<Preferences>) => void; finishOnboarding: (demo: boolean) => void
}) {
  const [step, setStep] = useState(0)
  const [started, setStarted] = useState(false)
  const t = copy[language]
  const tr = (en: string, el: string) => localized(language, en, el)
  if (step === 0) return (
    <div className="welcome">
      <div className="welcome-content">
        <h1>{t.headline}</h1>
        <p>{tr('Set when you need hot water and how warm it should be. HelioPilot plans the heating around your equipment, weather and electricity rates.', 'Ορίστε πότε χρειάζεστε ζεστό νερό και σε ποια θερμοκρασία. Το HelioPilot σχεδιάζει τη θέρμανση σύμφωνα με τον εξοπλισμό, τον καιρό και τη χρέωση ρεύματος.')}</p>
        <div className="welcome-actions">
          <button type="button" className="button button--primary" onClick={() => {
            if (!started) setConfig({ ...config, solar: { ...config.solar, enabled: false },
              resistance: { ...config.resistance, enabled: false },
              heatPump: { ...config.heatPump, enabled: Boolean(config.heatPump.profile) } })
            setStarted(true)
            setStep(1)
          }}>{t.startSetup}<ArrowRight size={17} /></button>
          <button type="button" className="button" onClick={() => finishOnboarding(true)}><Play size={17} />{t.tryDemo}</button>
        </div>
      </div>
      <div className="welcome-visual"><FlowPanel config={config} state={state} language={language} /></div>
      <button type="button" className="text-button onboarding-language" aria-label={t.chooseLanguage}
        onClick={() => setPreferences({ language: language === 'el' ? 'en' : 'el' })}>
        <Globe2 size={17} />{language === 'el' ? 'English' : 'Ελληνικά'}
      </button>
    </div>
  )

  const window = config.household.windows[0]
  const targetWindow = {
    ...(window ?? { id: 'evening', days: [0, 1, 2, 3, 4, 5, 6], start: '20:00', end: '22:00' }),
    targetC: window?.targetC ?? 55,
  }
  const canContinue = Boolean(config.solar.enabled || config.resistance.enabled ||
    config.heatPump.profile || config.heatPump.modelReference)
  return (
    <div className="setup-shell">
      <div className="setup-progress">
        <progress value={step} max={2} aria-label={t.setupProgress} />
        <span className="tabular">{step} / 2</span>
      </div>
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-icon">{step === 1 ? <Thermometer size={24} /> : <CalendarClock size={23} />}</div>
        <h1 id="setup-title">{step === 1 ? tr('Your equipment', 'Ο εξοπλισμός σας') : tr('When should the water be ready?', 'Πότε θέλετε έτοιμο το νερό;')}</h1>
        <div className="setup-fields">
          {step === 1 ? <>
            <NumberField title={tr('Tank capacity (L)', 'Χωρητικότητα δοχείου (L)')}
              value={config.tank.capacityL} min={30} max={3000}
              onChange={(capacityL) => setConfig({ ...config, tank: { ...config.tank, capacityL } })} />
            <p className="secondary__note">{tr('Choose one or more heat sources for the simulation. Live monitoring requires separate server setup.', 'Επιλέξτε μία ή περισσότερες πηγές θέρμανσης για την προσομοίωση. Οι ζωντανές μετρήσεις απαιτούν ξεχωριστή ρύθμιση στον server.')}</p>
            <Toggle title={tr('Solar thermal collectors', 'Ηλιακός θερμοσίφωνας')} checked={config.solar.enabled}
              onChange={(enabled) => setConfig({ ...config, solar: { ...config.solar, enabled } })} />
            {config.solar.enabled && <NumberField title={tr('Collector area (m²)', 'Επιφάνεια συλλεκτών (m²)')}
              min={0.1} max={30} step={0.1} value={config.solar.areaM2}
              onChange={(areaM2) => setConfig({ ...config, solar: { ...config.solar, areaM2 } })} />}
            <Toggle title={tr('Electric heating element', 'Ηλεκτρική αντίσταση')} checked={config.resistance.enabled}
              onChange={(enabled) => setConfig({ ...config, resistance: { ...config.resistance, enabled } })} />
            {config.resistance.enabled && <NumberField title={tr('Element power (kW)', 'Ισχύς αντίστασης (kW)')}
              min={0.1} max={30} step={0.1} value={config.resistance.powerKW}
              onChange={(powerKW) => setConfig({ ...config, resistance: { ...config.resistance, powerKW } })} />}
            <p className="secondary__note">{tr('No heat pump? Leave the model blank.', 'Αν δεν έχετε αντλία θερμότητας, αφήστε το μοντέλο κενό.')}</p>
            <HardwarePicker language={language} equipment={config.heatPump}
              onSelect={(profile) => setConfig({ ...config, heatPump: applyHardwareProfile(config.heatPump, profile) })}
              onPending={(modelReference) => setConfig({
                ...config, heatPump: { ...config.heatPump, enabled: false, profile: undefined, modelReference },
              })} />
            {(config.heatPump.profile || config.heatPump.modelReference) &&
              <button type="button" className="text-button" onClick={() => setConfig({ ...config,
                heatPump: { ...config.heatPump, enabled: false, profile: undefined, modelReference: undefined },
              })}>{tr('Remove heat pump', 'Αφαίρεση αντλίας')}</button>}
          </> : <TemperatureWindowFields language={language} window={targetWindow} change={(patch) => {
            setConfig({ ...config, household: { ...config.household, windows: [{ ...targetWindow, ...patch }, ...config.household.windows.slice(1)] } })
          }} />}
          {step === 2 && <p className="secondary__note">{tr('The first prediction starts from an unheated tank at the assumed inlet temperature. Weather location and optional equipment can be adjusted later in Settings.', 'Η πρώτη πρόβλεψη ξεκινά με κρύο δοχείο στην εκτιμώμενη θερμοκρασία εισόδου. Αργότερα μπορείτε να αλλάξετε την τοποθεσία και τον προαιρετικό εξοπλισμό στις Ρυθμίσεις.')}</p>}
        </div>
        <div className="setup-actions">
          <button type="button" className="button" onClick={() => setStep(step - 1)}><ArrowLeft size={17} />{t.back}</button>
          {step === 1
            ? <button type="button" className="button button--primary" disabled={!canContinue} onClick={() => setStep(2)}>{t.next}<ArrowRight size={17} /></button>
            : <button type="button" className="button button--primary"
              disabled={targetWindow.days.length === 0 || targetWindow.start === targetWindow.end}
              onClick={() => finishOnboarding(false)}>{t.begin}<ArrowRight size={17} /></button>}
        </div>
      </section>
    </div>
  )
}

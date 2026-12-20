import { useEffect, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, CalendarClock, ChevronDown, CircleCheck, Clock3, Droplets, Gauge, MoveRight, Sun, TriangleAlert, X } from 'lucide-react'
import type { ShellProps } from '../app/types'
import { dayKey, mixedShowerL, storedThermalKWh, usableWaterL, VirtualHeatPump, weatherAt } from '../core'
import type { PlanAlternative } from '../core/types'
import { alternativeName, copy, date, euros, number, planReason, time } from '../localization/app'
import { FlowPanel } from '../components/FlowPanel'
import { WeatherPlanScenarios } from '../components/WeatherPlanScenarios'
import type { FlowDetail } from '../components/EnergyFlow'
import { BoxHeatingPlan, useBoxHeatingPlan } from '../components/BoxHeatingPlan'
import type { BoxPlannerStatus } from '../hardware/boxPlannerStatus'
import { TodayHotWaterPause } from '../components/TodayHotWaterPause'

type DetailRow = [label: string, value: string]

function FlowSheet({ kind, close, props, solar }: { kind: FlowDetail; close: () => void; props: ShellProps; solar?: BoxPlannerStatus['solar'] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  const { config, state, forecast, plan, language } = props
  const t = copy[language]
  const n = (value: number, digits = 1) => number(language, value, digits)
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const reading = state.last
  const weather = reading?.weather ?? weatherAt(forecast.hours, state.at)
  const day = dayKey(state.at, config.location.timeZone)
  const relevant = plan.steps.filter((step) => dayKey(step.at, config.location.timeZone) === day)
  const totalSolar = relevant.reduce((energy, step) => energy + step.metrics.solarKWh, 0)
  const planned = (name: 'heatPump' | 'resistance') => {
    const steps = plan.steps.filter((step) => step.metrics.action[name])
    return steps.length ? `${n(steps.length / 4, 2)} h · ${time(language, steps[0].at, config.location.timeZone)}` : t.noPlan
  }
  const status = (enabled: boolean, kw: number): string => enabled ? kw > .005 ? t.active : t.standby : t.off
  const simulatedRows: Record<FlowDetail, DetailRow[]> = {
    solar: [
      [t.irradiance, `${n(weather.tiltedWm2, 0)} W/m²`],
      [t.efficiency, reading ? `${n(reading.collectorEfficiency * 100)}%` : '—'],
      [t.output, `${n(reading?.solarKW ?? 0, 2)} kW`],
      [t.plannedSolar, `${n(plan.solarKWh, 2)} kWh`], [t.todaySolar, `${n(totalSolar, 2)} kWh`],
    ],
    pump: [
      [t.input, `${n(reading?.heatPumpInputKW ?? 0, 2)} kW`], [t.output, `${n(reading?.heatPumpOutputKW ?? 0, 2)} kW`],
      [t.cop, reading?.heatPumpCOP ? n(reading.heatPumpCOP, 2) : '—'], [t.outdoor, `${n(weather.temperatureC)}°C`],
      [t.planned, planned('heatPump')],
    ],
    resistance: [[t.power, `${n(reading?.resistanceKW ?? 0, 2)} kW`], [t.planned, planned('resistance')]],
    tank: [
      [t.pumpTankReading, `${n(VirtualHeatPump.tankTemperature(state).value)}°C`],
      [t.capacity, `${n(config.tank.capacityL, 0)} L`],
      [t.stored, `${n(storedThermalKWh(config, state.tank), 2)} kWh`],
      [t.available, `${n(usableWaterL(config, state.tank), 0)} L`],
      [t.showers, n(Math.floor(usableWaterL(config, state.tank) / Math.max(1, mixedShowerL(config))), 0)],
      [t.loss, `${n(reading?.lossKWh ?? 0, 3)} kWh`],
    ],
    shower: [[t.delivered, `${n(reading?.deliveredL ?? 0)} L`], [t.unmet, `${n(reading?.unmetL ?? 0)} L`],
      [t.available, `${n(usableWaterL(config, state.tank), 0)} L`]],
    cold: [[t.cold, `${n(config.tank.inletC)}°C`], [t.supply, `${n(reading?.deliveredL ?? 0)} L`]],
  }
  const pump = props.controllerReading?.heatPump?.status === 'live' ? props.controllerReading.heatPump : null
  const actualTemperature = pump?.tankC == null ? '—' : `${n(pump.tankC)}°C`
  const unavailable = tr('Reading unavailable', 'Μέτρηση μη διαθέσιμη')
  const dhw = pump?.dhwEnabled == null ? unavailable : pump.dhwEnabled ? tr('Enabled', 'Ενεργό') : tr('Disabled', 'Ανενεργό')
  const relay = props.controllerReading?.status === 'live' ? props.controllerReading.enabled : null
  const measuredRows: Partial<Record<FlowDetail, DetailRow[]>> = {
    solar: solar ? [
      [tr('Estimated thermal output now', 'Εκτίμηση θερμικής ισχύος τώρα'), solar.estimatedKW == null ? '—' : `≈ ${n(solar.estimatedKW, 2)} kW`],
      [tr('Estimate based on', 'Βάση εκτίμησης'), solar.estimateSource === 'tank-assisted'
        ? tr(`Forecast and the last ${solar.recentMinutes} min of tank readings`, `Πρόγνωση και μετρήσεις δοχείου των τελευταίων ${solar.recentMinutes} λεπτών`)
        : tr('Weather forecast and collector model', 'Πρόγνωση και μοντέλο συλλεκτών')],
      ...(solar.dayStoredHeat ? [[
        tr('Heat stored while both heaters were off', 'Θερμότητα που αποθηκεύτηκε με αντλία και αντίσταση κλειστές'),
        `≈ ${n(solar.dayStoredHeat.kWh)} kWh · ${time(language, solar.dayStoredHeat.from, config.location.timeZone)}–${time(language, solar.dayStoredHeat.until, config.location.timeZone)}`,
      ] as DetailRow] : []),
      [tr('Forecast irradiance', 'Εκτιμώμενη ακτινοβολία'), solar.forecastIrradiance == null ? '—' : `≈ ${n(solar.forecastIrradiance, 0)} W/m²`],
      [tr('Estimated heat, next 24 hours', 'Εκτίμηση θερμότητας για τις επόμενες 24 ώρες'), `≈ ${n(solar.kWh)} kWh`],
      [tr('Hours used for learning', 'Ώρες μέτρησης για τη μάθηση'), n(solar.samples, 0)],
    ] : [[tr('Status', 'Κατάσταση'), config.solar.enabled ? tr('Waiting for the box estimate', 'Αναμονή εκτίμησης από το box') : t.off]],
    tank: [[t.pumpTankReading, actualTemperature], [t.capacity, `${n(config.tank.capacityL, 0)} L`]],
    pump: [[tr('DHW setting', 'Ρύθμιση ΖΝΧ'), dhw]],
    resistance: [[tr('Relay', 'Ρελέ'), relay == null ? unavailable : relay ? tr('On', 'Ανοιχτό') : tr('Off', 'Κλειστό')]],
  }
  const rows = props.liveHousehold ? measuredRows[kind] ?? [[tr('Status', 'Κατάσταση'), unavailable]] : simulatedRows[kind]
  const label = props.liveHousehold ? (kind === 'tank' || kind === 'pump' ? 'iLetComfort'
    : kind === 'solar' ? tr('Box estimate', 'Εκτίμηση από το box') : tr('Equipment readings', 'Μετρήσεις συσκευών'))
    : kind === 'solar' ? status(config.solar.enabled, reading?.solarKW ?? 0)
    : kind === 'pump' ? status(config.heatPump.enabled, reading?.heatPumpOutputKW ?? 0)
    : kind === 'resistance' ? status(config.resistance.enabled, reading?.resistanceKW ?? 0) : t.simulated
  return (
    <dialog ref={dialog} className="flow-sheet" aria-labelledby="flow-sheet-title" onClose={close}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="sheet-content">
        <header className="sheet-heading">
          <div><p className="eyebrow">{label}</p><h2 id="flow-sheet-title">{t[kind]}</h2></div>
          <button type="button" className="icon-button" autoFocus aria-label={t.close} onClick={close}><X size={21} /></button>
        </header>
        <dl className="sheet-readings">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {!props.liveHousehold && (kind === 'pump' || kind === 'resistance') && <p className="sheet-reason">{props.planning ? t.loading : planReason(language, plan.reason)}</p>}
      </div>
    </dialog>
  )
}

function Why({ language, plan, config, navigate }: Pick<ShellProps, 'language' | 'plan' | 'config' | 'navigate'>) {
  const t = copy[language]
  const n = (value: number, digits = 1) => number(language, value, digits)
  const rejectionLabels: Record<PlanAlternative['reason'], string> = language === 'el'
    ? { shortfall: 'Ακάλυπτη ζήτηση', moreElectricity: 'Περισσότερο ρεύμα', moreCost: 'Μεγαλύτερο κόστος', later: 'Αργότερη ετοιμότητα', tradeoff: 'Διαφορετικός συνδυασμός κόστους και απόδοσης' }
    : { shortfall: 'Unmet demand', moreElectricity: 'More electricity', moreCost: 'Higher cost', later: 'Later readiness', tradeoff: 'Different cost and efficiency trade-off' }
  const firstHeat = plan.steps.find((step) => step.metrics.action.heatPump || step.metrics.action.resistance)
  return (
    <details className="decision" data-testid="decision">
      <summary><span className="decision-icon"><Gauge size={18} /></span><span>{t.why}</span><ChevronDown className="decision-chevron" size={18} /></summary>
      <div className="decision-content">
        <p>{planReason(language, plan.reason)}</p>
        <dl className="decision-facts">
          <div><dt>{t.horizon}</dt><dd>{n(plan.steps.length / 4, 0)} h</dd></div>
          <div><dt>{t.plannedEnergy}</dt><dd>{n(plan.electricityKWh, 2)} kWh</dd></div>
          <div><dt>{t.expectedCost}</dt><dd>{euros(language, plan.costEUR)}</dd></div>
          <div><dt>{t.plannedSolar}</dt><dd>{n(plan.solarKWh, 2)} kWh</dd></div>
          {firstHeat && <div><dt>{t.weatherConditions}</dt><dd>{n(firstHeat.weather.temperatureC)}°C · {n(firstHeat.weather.tiltedWm2, 0)} W/m²</dd></div>}
          {plan.readyAt !== null && <div><dt>{t.readyAt}</dt><dd>{time(language, plan.readyAt, config.location.timeZone)}</dd></div>}
          {plan.temperature && <div>
            <dt>{language === 'el' ? 'Συμμόρφωση θερμοκρασίας' : 'Temperature compliance'}</dt>
            <dd>{plan.temperature.service.compliantCheckpoints}/{plan.temperature.service.checkpoints}</dd>
          </div>}
        </dl>
        <WeatherPlanScenarios language={language} projections={plan.projections} bufferedDemand={config.preference === 'availability'} />
        {plan.alternatives.length > 0 && <ul className="decision-alternatives">{plan.alternatives.map((alternative) => (
          <li key={alternative.id}>
            <div><strong>{alternativeName(language, alternative.id)}</strong><small>{rejectionLabels[alternative.reason]}</small></div>
            <span>{n(alternative.electricityKWh, 2)} kWh</span>
            <span>{euros(language, alternative.costEUR)}</span>
            {alternative.shortfallL > .1 && <span>{n(alternative.shortfallL, 0)} L</span>}
          </li>
        ))}</ul>}
        <button type="button" className="text-button" onClick={() => navigate('comparison')}>{t.compare}<ArrowUpRight size={17} /></button>
      </div>
    </details>
  )
}

export default function Home(props: ShellProps) {
  const { config, state, plan, forecast, language, planning, navigate, playing, busy, play, pause, step } = props
  const [detail, setDetail] = useState<FlowDetail | null>(null)
  const boxPlan = useBoxHeatingPlan(props.liveHousehold && props.canShareSetup)
  const t = copy[language]
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const n = (value: number, digits = 0) => number(language, value, digits)
  const tz = config.location.timeZone
  const day = dayKey(state.at, tz)
  const next = plan.steps.find((item) => item.metrics.action.heatPump || item.metrics.action.resistance)
  const nextLabel = next
    ? [next.metrics.action.heatPump ? t.pump : '', next.metrics.action.resistance ? t.resistance : ''].filter(Boolean).join(' + ')
    : plan.steps.some((item) => item.metrics.solarKW > .005) ? t.solar : t.waiting
  const readyTime = plan.readyAt !== null && plan.readyAt > state.at ? time(language, plan.readyAt, tz) : null
  const readyDay = plan.readyAt !== null && dayKey(plan.readyAt, tz) !== day ? date(language, plan.readyAt, tz) : null
  const readyNow = plan.readyAt !== null && plan.readyAt <= state.at
  const goal = props.urgentL <= 0 ? plan.temperature : undefined
  const risk = goal ? !goal.compliant : !plan.feasible
  const startDifference = goal && goal.predictedAtStartC !== null ? goal.predictedAtStartC - goal.targetC : 0
  const riskMessage = startDifference > .5
    ? tr('Predicted above the target at the start.', 'Πρόβλεψη πάνω από τον στόχο στην έναρξη.')
    : startDifference < -.5
      ? tr('Predicted below the target at the start.', 'Πρόβλεψη κάτω από τον στόχο στην έναρξη.')
      : tr('The full temperature window is unlikely to be met.', 'Η θερμοκρασία πιθανότατα δεν θα διατηρηθεί σε όλο το διάστημα.')
  const readyTitle = planning ? '—' : risk ? t.noDeadline : readyNow ? t.readyNow : readyTime ?? t.noDemand
  const start = goal ? goal.heatingStartAt ?? (next && next.at < goal.endAt ? next.at : null) : next?.at ?? null
  const goalDate = goal && dayKey(goal.startAt, tz) !== day ? date(language, goal.startAt, tz) : null
  const goalTime = goal ? `${time(language, goal.startAt, tz)}–${time(language, goal.endAt, tz)}` : null
  const forecastLabel = props.weatherOverride ? t.manualWeather : forecast.source === 'live' ? t.fresh : forecast.source === 'cached' ? t.cached : t.demoWeather
  if (props.liveHousehold) return <div className="home-screen">
    <header className="overview-heading">
      <div><p className="overview-date">{date(language, Date.now(), tz)}</p><h1>{t.overview}</h1></div>
      <button className="button overview-schedule" type="button" onClick={() => navigate('schedule')}><CalendarClock size={17} />{t.schedule}</button>
    </header>
    <div className="home-grid">
      <FlowPanel config={config} state={state} language={language} onSelect={setDetail} liveReading={props.controllerReading ?? null}
        solarEstimateKW={boxPlan?.solar?.estimatedKW} />
      {props.canShareSetup && <BoxHeatingPlan language={language} timeZone={tz} showTemperature={false} externalStatus={boxPlan ?? null} />}
      {props.canShareSetup && <TodayHotWaterPause language={language} timeZone={tz} reading={props.controllerReading ?? null} />}
    </div>
    {detail && <FlowSheet kind={detail} close={() => setDetail(null)} props={props} solar={boxPlan?.solar} />}
  </div>
  return (
    <div className="home-screen">
      <header className="overview-heading">
        <div><p className="overview-date">{date(language, state.at, tz)}</p><h1>{t.overview}</h1></div>
        <button className="button overview-schedule" type="button" onClick={() => navigate('schedule')}><CalendarClock size={17} />{t.schedule}</button>
      </header>
      <div className="home-grid">
        <FlowPanel config={config} state={state} language={language} onSelect={setDetail}
          controls={{ playing, busy, toggle: playing ? pause : play, step }} />
        <section className="readiness" aria-label={t.readiness}>
          <div className="readiness-top">
            <div className={`readiness-icon ${risk ? 'is-risk' : ''}`}>
              {risk ? <TriangleAlert size={21} /> : readyNow ? <CircleCheck size={21} /> : <Droplets size={21} />}
            </div>
            <h2>{goal ? tr('Hot-water target', 'Στόχος ζεστού νερού') : t.readiness}</h2>
          </div>
          <div className="readiness-value">
            <strong data-testid="readiness-value" className={(goal || readyTime && !risk) ? 'is-time' : ''}>{goal ? `${n(goal.targetC)}°C` : readyTitle}</strong>
            <span>{goal ? [goalDate, goalTime].filter(Boolean).join(' · ')
              : planning ? t.loading : risk ? `${n(plan.shortfallL)} L · ${t.shortfall}` : readyDay ?? (readyTime ? t.readyAt : t.estimated)}</span>
          </div>
          {goal && <dl className="plan-key-facts">
            <div><dt>{tr('Predicted at start', 'Πρόβλεψη στην έναρξη')}</dt><dd>{goal.predictedAtStartC === null ? '—' : `${n(goal.predictedAtStartC, 1)}°C`}</dd></div>
            <div><dt>{tr('Heating starts', 'Έναρξη θέρμανσης')}</dt><dd>{start === null ? '—' : start <= state.at ? t.now : time(language, start, tz)}</dd></div>
            <div><dt>{tr('Heating time', 'Διάρκεια θέρμανσης')}</dt><dd>{n(goal.heatingHours * 60)} min</dd></div>
            <div><dt>{tr('Estimated energy · cost', 'Εκτίμηση ενέργειας · κόστους')}</dt><dd>{n(goal.electricityKWh, 2)} kWh · {euros(language, goal.costEUR)}</dd></div>
          </dl>}
          {goal && config.tariff.intervalSource === 'wholesale-indexed' && <p className="secondary__note">{tr('Wholesale-indexed estimate', 'Εκτίμηση βάσει τιμής χονδρικής')}</p>}
          {goal && !config.tariff.intervalSource && config.tariff.baseSource !== 'user-entered' && config.tariff.baseEURPerKWh === .25
            && <p className="secondary__note">{tr('Uses the illustrative electricity rate', 'Χρησιμοποιεί την ενδεικτική τιμή ρεύματος')}</p>}
          <p className={`readiness-reason ${risk ? 'readiness-reason--risk' : ''}`}>{planning ? ' ' : risk && goal ? riskMessage : planReason(language, plan.reason)}</p>
          {!goal && <div className="next-action">
            <div className="next-action-icon"><Clock3 size={18} aria-hidden="true" /></div>
            <div><span>{t.nextAction}</span><strong>{planning ? '—' : nextLabel}</strong></div>
            {next && <time className="tabular">{next.at <= state.at ? t.now : time(language, next.at, tz)}</time>}
          </div>}
          {config.heatPump.modelReference && !config.heatPump.profile && <button className="text-button weather-link" type="button" onClick={() => navigate('settings')}>
            <TriangleAlert size={16} />{tr('Heat pump specifications unavailable', 'Προδιαγραφές αντλίας μη διαθέσιμες')}<MoveRight size={16} />
          </button>}
          <button className="text-button weather-link" type="button" onClick={() => navigate('forecast')}>
            <Sun size={16} />{forecastLabel}<MoveRight size={16} />
          </button>
        </section>
      </div>
      <div className="home-bottom">
        <Why {...props} />
        <button type="button" className="lab-link" onClick={() => navigate('lab')}><span>{t.lab}</span><ArrowDownRight size={17} /></button>
      </div>
      {detail && <FlowSheet kind={detail} close={() => setDetail(null)} props={props} />}
    </div>
  )
}

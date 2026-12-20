import { CalendarClock, Droplets, Fan, Sun, Zap } from 'lucide-react'
import type { ShellProps } from '../app/types'
import { useBoxHeatingPlan } from '../components/BoxHeatingPlan'
import { TodayHotWaterPause } from '../components/TodayHotWaterPause'
import type { HeatSource } from '../hardware/boxProjection'
import { Panel, ScreenTitle } from './secondaryUI'
import './secondary.css'
import './projection.css'

const sourceIcons = { solar: Sun, pump: Fan, resistance: Zap }
const sourceOrder = ['solar', 'pump', 'resistance'] as const

export default function Projection({ language, config, liveHousehold, canShareSetup, controllerReading }: ShellProps) {
  const live = liveHousehold && canShareSetup
  const status = useBoxHeatingPlan(live)
  const projection = status?.projection
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const title = tr('Today’s outlook', 'Προβολή ημέρας')
  const timeZone = config.location.timeZone
  const clock = new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const datedClock = new Intl.DateTimeFormat(language, { timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const date = new Intl.DateTimeFormat(language, { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 })
  const energyNumber = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })
  const celsius = (value: number | null) => value === null ? '—' : `${number.format(value)}°C`
  const thermal = (value: number) => `${energyNumber.format(value)} kWh`
  const duration = (minutes: number) => {
    const rounded = Math.round(minutes)
    if (rounded < 1) return '—'
    const hours = Math.floor(rounded / 60)
    const remainder = rounded % 60
    return [hours ? `${hours} ${tr('h', 'ώ.')}` : '', remainder ? `${remainder} ${tr('min', 'λ.')}` : ''].filter(Boolean).join(' ')
  }
  const sourceNames: Record<HeatSource, string> = {
    solar: tr('Solar collector', 'Ηλιακός'), pump: tr('Heat pump', 'Αντλία'), resistance: tr('Resistance', 'Αντίσταση'),
  }

  if (!projection) {
    const message = !live ? tr('Connect to the live household to see the box outlook.', 'Η προβολή είναι διαθέσιμη στο πραγματικό νοικοκυριό.')
      : status?.state === 'forecast' ? tr('The box is waiting for a weather forecast.', 'Το box περιμένει πρόγνωση καιρού.')
        : status?.state === 'temperature' ? tr('The box is waiting for a tank reading.', 'Το box περιμένει μέτρηση δοχείου.')
          : status?.state === 'setup' ? tr('The box is waiting for the household setup.', 'Το box περιμένει τη ρύθμιση του νοικοκυριού.')
            : status?.state === 'unavailable' ? tr('Box outlook temporarily unavailable.', 'Η προβολή του box δεν είναι διαθέσιμη αυτή τη στιγμή.')
              : tr('Loading the box outlook…', 'Φόρτωση της προβολής του box…')
    return <div className="secondary"><ScreenTitle title={title} />
      {live && <TodayHotWaterPause language={language} timeZone={timeZone} reading={controllerReading ?? null} />}
      <p role="status">{message}</p>
    </div>
  }

  const { target, sources, timeline } = projection
  const stats = status?.todayEnergy
  const paused = (controllerReading?.hotWaterPause?.until ?? status?.pausedUntil ?? 0) > Date.now()
  const pump = timeline.find(item => item.source === 'pump')
  const resistance = timeline.find(item => item.source === 'resistance')
  const solar = sources.solar
  const dayChange = projection.endC === null ? null : projection.endC - projection.tankC
  const coverage = target && target.expectedCovered === target.checkpoints && target.conservativeCovered === target.checkpoints
  const windowTime = target && date.format(target.startAt) === date.format(projection.at) ? clock : datedClock
  const summary = [
    solar.thermalKWh >= .01 && tr(
      `Solar is expected to add ${thermal(solar.thermalKWh)} of heat before midnight.`,
      `Ο ηλιακός εκτιμάται ότι θα δώσει ${thermal(solar.thermalKWh)} θερμότητας μέχρι τα μεσάνυχτα.`,
    ),
    pump && tr(`The plan starts the heat pump at ${clock.format(pump.startAt)}.`, `Το πλάνο προβλέπει έναρξη αντλίας στις ${clock.format(pump.startAt)}.`),
    resistance ? tr(`If needed, resistance is planned from ${clock.format(resistance.startAt)} for about ${duration(sources.resistance.minutes)} in total.`,
      `Αν χρειαστεί, προβλέπεται εφεδρεία από τις ${clock.format(resistance.startAt)} για περίπου ${duration(sources.resistance.minutes)} συνολικά.`)
      : tr('The current plan requires no resistance today.', 'Το τρέχον πλάνο δεν χρειάζεται αντίσταση για το υπόλοιπο της ημέρας.'),
  ].filter(Boolean).join(' ')

  return <div className="secondary">
    <ScreenTitle title={title} description={tr('If the weather and scheduled use follow the current forecast.', 'Αν ο καιρός και η χρήση νερού εξελιχθούν όπως υπολογίζει τώρα το box.')} />
    <TodayHotWaterPause language={language} timeZone={timeZone} reading={controllerReading ?? null} />
    <Panel title={tr('From now to midnight', 'Από τώρα μέχρι τα μεσάνυχτα')} icon={<Droplets size={20} />}>
      <div className="projection-temperatures">
        <div><span>{tr('Measured now', 'Μέτρηση τώρα')}</span><strong>{celsius(projection.tankC)}</strong></div>
        <div><span>{tr('Estimated at midnight', 'Εκτίμηση στις 24:00')}</span><strong>{celsius(projection.endC)}</strong>
          {dayChange !== null && <small>{dayChange >= .05 ? '+' : ''}{celsius(dayChange)} {tr('from now', 'από τώρα')}</small>}</div>
      </div>
      <p className="projection-summary">{paused
        ? tr('Automatic heating is paused. Solar heat is still available.', 'Η αυτόματη θέρμανση είναι σε παύση. Ο ηλιακός συνεχίζει να συνεισφέρει.')
        : summary}</p>
      {status && ((config.heatPump.enabled && !status.heatPumpArmed) || (config.resistance.enabled && !status.resistanceArmed)) &&
        <p className="secondary__note">{tr('One or more sources in the plan are awaiting approval on the box.', 'Μία ή περισσότερες πηγές του πλάνου περιμένουν έγκριση στο box.')}</p>}
      <p className="secondary__note">{tr('Calculated at', 'Υπολογίστηκε στις')} {clock.format(projection.at)}
        {status?.forecastAt && ` · ${tr('Forecast from', 'Πρόγνωση από')} ${datedClock.format(status.forecastAt)}`}.
        {projection.expectedDrawL >= .5 ? ` ${tr('Scheduled water use', 'Προγραμματισμένη χρήση νερού')} ${number.format(projection.expectedDrawL)} L.`
          : ` ${tr('Assumes no extra hot water use.', 'Η προβολή υποθέτει ότι δεν θα υπάρξει πρόσθετη χρήση ζεστού νερού.')}`}
      </p>
    </Panel>
    {target && !paused && <Panel title={tr('Hot-water target', 'Στόχος ζεστού νερού')} icon={<CalendarClock size={20} />}>
      <dl className="secondary__reading">
        <div><dt>{tr('Scheduled', 'Πρόγραμμα')}</dt><dd>{celsius(target.targetC)} · {windowTime.format(target.startAt)}–{clock.format(target.endAt)}</dd></div>
        {target.predictedStartC !== null && <div><dt>{tr('Expected at start', 'Εκτίμηση στην έναρξη')}</dt><dd>{celsius(target.predictedStartC)}</dd></div>}
        {target.conservativeStartC !== null && <div><dt>{tr('If conditions are less favorable', 'Σε δυσμενέστερες συνθήκες')}</dt><dd>{celsius(target.conservativeStartC)}</dd></div>}
        <div><dt>{tr('Expected at end', 'Εκτίμηση στο τέλος')}</dt><dd>{celsius(target.predictedEndC)}</dd></div>
      </dl>
      <p className="secondary__note">{coverage ? tr('Both scenarios cover the scheduled window.', 'Και τα δύο σενάρια καλύπτουν το προγραμματισμένο διάστημα.')
        : tr('The temperature may move outside the target range during part of the window.', 'Η θερμοκρασία ενδέχεται να βγει από το εύρος στόχου για μέρος του διαστήματος.')}</p>
    </Panel>}
    <Panel title={tr('Heat sources until midnight', 'Πηγές θερμότητας μέχρι τα μεσάνυχτα')}>
      <ol className="projection-sources">
        {sourceOrder.filter(source => !paused || source === 'solar').map(source => {
          const Icon = sourceIcons[source]
          const totals = sources[source]
          const runs = timeline.filter(run => run.source === source)
          return <li key={source} data-source={source}>
            <div className="projection-source-title"><Icon size={20} aria-hidden="true" /><strong>{sourceNames[source]}</strong>
              <span>{thermal(totals.thermalKWh)} {tr('heat', 'θερμότητας')}</span>
            </div>
            {runs.length ? <>
              <div className="projection-source-meta">
                <span>≈ {duration(totals.minutes)}</span>
                {source === 'solar' ? <span>≈ +{celsius(totals.temperatureEquivalentC)} {tr('without draws or losses', 'χωρίς χρήση νερού ή απώλειες')}</span>
                  : <span>≈ {thermal(totals.electricKWh)} {tr('electricity', 'ρεύματος')}</span>}
              </div>
              <ul className="projection-runs" aria-label={tr('Expected time windows', 'Εκτιμώμενες ώρες')}>
                {runs.map(run => <li key={run.startAt}>{clock.format(run.startAt)}–{clock.format(run.endAt)}</li>)}
              </ul>
            </> : <p className="secondary__note">{source === 'resistance' ? tr('Standby backup', 'Εφεδρεία σε αναμονή')
              : tr('No heat expected for the rest of today', 'Δεν προβλέπεται θερμότητα για το υπόλοιπο της ημέρας')}</p>}
          </li>
        })}
      </ol>
    </Panel>
    <Panel title={tr('Daily electricity for hot water', 'Ημερήσιο ρεύμα για ζεστό νερό')} icon={<Zap size={20} />}>
      {stats ? <>
        <dl className="secondary__reading">
          <div><dt>{tr('With HelioPilot', 'Με HelioPilot')}</dt><dd>≈ {thermal(stats.withHelioPilot.kWh)}</dd></div>
          <div><dt>{tr('Without HelioPilot', 'Χωρίς HelioPilot')}</dt><dd>≈ {thermal(stats.withoutHelioPilot.kWh)}</dd></div>
          {stats.withHelioPilot.checkpoints > 0 && <div>
            <dt>{tr('Temperature checks met · with / without', 'Κάλυψη ελέγχων θερμοκρασίας · με / χωρίς')}</dt>
            <dd>{stats.withHelioPilot.covered}/{stats.withHelioPilot.checkpoints} / {stats.withoutHelioPilot.covered}/{stats.withoutHelioPilot.checkpoints}</dd>
          </div>}
          {stats.savingKWh !== null && <div>
            <dt>{stats.savingKWh >= 0 ? tr('Estimated savings with HelioPilot', 'Εκτιμώμενη εξοικονόμηση με HelioPilot')
              : tr('Estimated extra use with HelioPilot', 'Εκτιμώμενη επιπλέον κατανάλωση με HelioPilot')}</dt>
            <dd>≈ {thermal(Math.abs(stats.savingKWh))}</dd>
          </div>}
        </dl>
        <p className="secondary__note">{tr(
          `Model estimates for a full scheduled day, starting at ${celsius(stats.initialTankC)} from the tank reading at ${clock.format(stats.initialReadingAt)}. Both cases use the same equipment, weather and hot-water schedule. The comparison uses the conventional ${stats.baseline}. Manual actions and daily pauses are excluded.`,
          `Εκτίμηση για πλήρη ημέρα προγράμματος, με αρχική μέτρηση ${celsius(stats.initialTankC)} στις ${clock.format(stats.initialReadingAt)}. Ίδιος εξοπλισμός, καιρός και πρόγραμμα και στα δύο σενάρια. Η σύγκριση γίνεται με συμβατικό ${stats.baseline === 'timer' ? 'χρονοδιακόπτη' : 'θερμοστάτη'}. Χειροκίνητες ενέργειες και παύσεις εξαιρούνται.`,
        )}</p>
        {stats.savingKWh === null && <p className="secondary__note">{tr('Savings are shown when both schedules deliver the requested service.', 'Η εξοικονόμηση εμφανίζεται όταν και τα δύο σενάρια καλύπτουν τον στόχο.')}</p>}
        {stats.recorded && <>
          <strong>{tr('Device readings until', 'Ενδείξεις συσκευών έως τις')} {clock.format(stats.recorded.at)}</strong>
          <dl className="secondary__reading">
            <div><dt>{tr('Estimated resistance use from relay on-time', 'Εκτίμηση ρεύματος αντίστασης από τον χρόνο του ρελέ')}</dt>
              <dd>{stats.recorded.relayKWh === null ? '—' : `≈ ${thermal(stats.recorded.relayKWh)}`}</dd></div>
            <div><dt>{tr('Heat pump hot-water mode enabled', 'Χρόνος με ΖΝΧ αντλίας ενεργό')}</dt>
              <dd>{stats.recorded.dhwMinutes === null ? '—' : `≈ ${duration(stats.recorded.dhwMinutes)}`}</dd></div>
          </dl>
          <p className="secondary__note">{tr('The heat pump does not report a separate hot-water electricity reading.',
            'Η αντλία δεν δίνει ξεχωριστή μέτρηση ρεύματος για το ζεστό νερό.')}</p>
        </>}
      </> : <p className="secondary__note">{tr('The comparison needs a tank reading from the start of today and a full day of weather.',
        'Η σύγκριση χρειάζεται μέτρηση δοχείου στην αρχή της ημέρας και δεδομένα καιρού για όλη την ημέρα.')}</p>}
    </Panel>
  </div>
}

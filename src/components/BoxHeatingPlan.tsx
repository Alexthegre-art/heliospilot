import { useEffect, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { Language } from '../app/types'
import type { BoxPlannerStatus } from '../hardware/boxPlannerStatus'
import { Panel } from '../screens/secondaryUI'

const modelName = 'Helios AI 1.0'

export function useBoxHeatingPlan(enabled = true) {
  const [status, setStatus] = useState<BoxPlannerStatus>()
  useEffect(() => {
    if (!enabled) return
    const lifetime = new AbortController()
    async function read() {
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(6000)])
        const response = await fetch('/api/admin/heating-plan', { cache: 'no-store', signal })
        if (!response.ok) throw new Error('Box planner unavailable')
        const value = await response.json() as BoxPlannerStatus
        if (!lifetime.signal.aborted) setStatus(value)
      } catch {
        if (!lifetime.signal.aborted) setStatus({ state: 'unavailable', checkedAt: Date.now() })
      }
    }
    void read()
    const timer = window.setInterval(() => { void read() }, 30_000)
    return () => { lifetime.abort(); window.clearInterval(timer) }
  }, [enabled])
  return status
}

export function BoxHeatingPlan({ language, timeZone, showTemperature = true, externalStatus, learningSettings = false }: {
  language: Language; timeZone: string; showTemperature?: boolean; externalStatus?: BoxPlannerStatus | null; learningSettings?: boolean
}) {
  const internalStatus = useBoxHeatingPlan(externalStatus === undefined)
  const status = externalStatus === undefined ? internalStatus : externalStatus
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const pump = status?.pumpLearning
  const validation = pump?.validation
  const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })

  const format = (at?: number | null) => at == null ? '—' : new Intl.DateTimeFormat(language, {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at)
  const message = status?.state === 'setup' ? tr('Save the household setup to start planning on the box.', 'Αποθήκευσε το setup του νοικοκυριού για να ξεκινήσει ο σχεδιασμός στο box.')
    : status?.state === 'temperature' ? tr('Waiting for a fresh tank temperature.', 'Αναμονή για πρόσφατη μέτρηση δοχείου.')
      : status?.state === 'forecast' ? tr('Waiting for the weather forecast.', 'Αναμονή για πρόγνωση καιρού.')
        : status?.state === 'unavailable' ? tr('Box plan unavailable.', 'Το πλάνο του box δεν είναι διαθέσιμο.')
          : tr('Loading the box plan…', 'Φόρτωση πλάνου από το box…')

  return <>{learningSettings && <Panel title={tr('Automatic learning on the box', 'Αυτόματη μάθηση στο box')} description={modelName}>
    <p>{tr('Every 30 minutes, the box checks for usable heat pump and solar observations.', 'Κάθε 30 λεπτά το box ελέγχει για κατάλληλες μετρήσεις αντλίας και ηλιακού.')}</p>
    <p className="secondary__note">{status?.state === 'planned' && status.solar
      ? tr(`Active · ${status.solar.samples} usable hours · ${status.solar.bands}/3 calibrated light ranges`,
        `Ενεργή · ${status.solar.samples} αξιοποιήσιμες ώρες · ${status.solar.bands}/3 βαθμονομημένα επίπεδα ηλιοφάνειας`)
      : message}</p>
    {pump?.samplesToday !== undefined && <p className="secondary__note">{tr(
      `Today’s usable readings · Heat pump ${pump.samplesToday} intervals · Solar ${status?.solar?.samplesToday ?? 0} hours`,
      `Κατάλληλες μετρήσεις σήμερα · Αντλία ${pump.samplesToday} διαστήματα · Ηλιακός ${status?.solar?.samplesToday ?? 0} ώρες`)}</p>}
    {validation && <p className="secondary__note">{tr(
      `Pump warm-up prediction error on a newer day (${validation.samples} intervals) · ${decimal.format(validation.baselineErrorCPerHour)} → ${decimal.format(validation.learnedErrorCPerHour)} °C/h`,
      `Σφάλμα πρόβλεψης ρυθμού θέρμανσης αντλίας σε νεότερη ημέρα (${validation.samples} διαστήματα) · ${decimal.format(validation.baselineErrorCPerHour)} → ${decimal.format(validation.learnedErrorCPerHour)} °C/ώρα`)}</p>}
    <a className="text-button" href="#history">{tr('View decision history', 'Ιστορικό αποφάσεων')}</a>
  </Panel>}
  <Panel title={tr('Heating plan on the box', 'Πλάνο θέρμανσης στο box')} icon={<CalendarClock size={20} />}
    description={learningSettings ? undefined : modelName}>
    <p className="secondary__note">{status?.heatPumpArmed && status.resistanceArmed
      ? tr('Automatic control is enabled for both heating sources.', 'Ο αυτόματος έλεγχος αντλίας και αντίστασης είναι ενεργός.')
      : status?.heatPumpArmed ? tr('Automatic heat pump control is enabled.', 'Ο αυτόματος έλεγχος της αντλίας είναι ενεργός.')
        : status?.resistanceArmed ? tr('Automatic resistance heating is enabled.', 'Ο αυτόματος έλεγχος της αντίστασης είναι ενεργός.')
          : tr('The box previews the plan until the household setup is approved locally.', 'Το box υπολογίζει το πλάνο μέχρι να εγκριθεί τοπικά το setup του νοικοκυριού.')}</p>
    {status?.state === 'planned' ? <>
      <dl className="secondary__reading">
        {showTemperature && <div><dt>{tr('Measured tank', 'Μέτρηση δοχείου')}</dt><dd>{status.tankC} °C</dd></div>}
        <div><dt>{tr('Proposed heat pump start', 'Προτεινόμενη έναρξη αντλίας')}</dt><dd>{format(status.firstHeatPumpAt)}</dd></div>
        <div><dt>{tr('Hot-water target window', 'Διάστημα στόχου ζεστού νερού')}</dt><dd>
          {format(status.targetAt)}{status.targetEndAt && ` – ${new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(status.targetEndAt)}`}
        </dd></div>
        {learningSettings && status.pumpLearning && <div>
          <dt>{tr('Heat pump learning', 'Μάθηση αντλίας')}</dt>
          <dd>{status.pumpLearning.samples
            ? tr(`${status.pumpLearning.samples} usable intervals`, `${status.pumpLearning.samples} αξιοποιήσιμα διαστήματα`)
            : tr('Collecting data · conservative planning estimate', 'Συλλογή δεδομένων · συντηρητική εκτίμηση για το πλάνο')}
          </dd>
        </div>}
        {status.heatPumpQuietHours && <div><dt>{tr('DHW quiet hours', 'Ώρες παύσης ΖΝΧ αντλίας')}</dt>
          <dd>{status.heatPumpQuietHours.from}–{status.heatPumpQuietHours.until}</dd></div>}
        {(status.resistanceArmed || status.firstResistanceAt != null) && <div><dt>{tr('Proposed resistance start', 'Προτεινόμενη έναρξη αντίστασης')}</dt><dd>{format(status.firstResistanceAt)}</dd></div>}
        {status.forecastAt && <div><dt>{status.forecastSource === 'cached' ? tr('Saved forecast', 'Αποθηκευμένη πρόγνωση') : tr('Forecast updated', 'Ενημέρωση πρόγνωσης')}</dt>
          <dd>{format(status.forecastAt)}</dd></div>}
        {status.solar && <>
          <div><dt>{tr('Solar heat, next 24 h', 'Εκτίμηση ηλιακής θέρμανσης, 24 ώρες')}</dt>
            <dd>{new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(status.solar.kWh)} kWh</dd></div>
          <div><dt>{tr('Solar learning', 'Μάθηση ηλιακού')}</dt><dd>{status.solar.bands > 0
            ? tr(`${status.solar.bands}/3 light ranges calibrated`, `${status.solar.bands}/3 επίπεδα ηλιοφάνειας βαθμονομημένα`)
            : status.solar.samples > 0
              ? tr(`${status.solar.samples} usable hours · initial estimate`, `${status.solar.samples} ώρες μέτρησης · αρχική προσαρμογή`)
              : tr('Collecting usable measurements', 'Συλλογή κατάλληλων μετρήσεων')}</dd></div>
          {status.solar.lastObservation && <div>
            <dt>{tr('Latest solar observation', 'Τελευταία μέτρηση για τον ηλιακό')}</dt>
            <dd>{format(status.solar.lastObservation.at)} · {Math.round(status.solar.lastObservation.radiation)} W/m²
              {status.solar.lastObservation.riseC !== undefined && ` · +${status.solar.lastObservation.riseC} °C`}</dd>
          </div>}
        </>}
      </dl>
      {status.pausedUntil && status.pausedUntil > Date.now()
        ? <p className="secondary__note">{tr('Automatic hot-water heating is paused until midnight.', 'Η αυτόματη θέρμανση νερού είναι σε παύση μέχρι τα μεσάνυχτα.')}</p>
        : !status.feasible && <p className="secondary__note">{tr('The plan predicts a shortfall.', 'Το πλάνο προβλέπει ότι ίσως δεν καλυφθεί ο στόχος.')}</p>}
    </> : <p className="secondary__note" role="status">{message}</p>}
  </Panel></>
}

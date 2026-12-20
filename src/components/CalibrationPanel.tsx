import { useState } from 'react'
import { Activity } from 'lucide-react'
import type { ShellProps } from '../app/types'
import { calibrationSummary } from '../adaptive'
import { formatNumber, localized } from '../screens/secondaryText'
import { Panel, SelectField } from '../screens/secondaryUI'

type Props = Pick<ShellProps, 'language' | 'calibration' | 'importObservations' | 'resetLearning' | 'presetId'>

export function CalibrationPanel({ language, calibration, importObservations, resetLearning, presetId }: Props) {
  const [quality, setQuality] = useState<'imported' | 'simulated'>('imported')
  const [file, setFile] = useState<File | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const tr = (en: string, el: string) => localized(language, en, el)
  const summary = calibrationSummary(calibration)
  const confidence = {
    idle: tr('Awaiting data', 'Αναμονή δεδομένων'), calibrating: tr('Calibrating', 'Βαθμονόμηση'),
    low: tr('Low', 'Χαμηλή'), medium: tr('Medium', 'Μεσαία'), high: tr('High', 'Υψηλή'),
  }
  const source = {
    simulated: tr('Simulated replay', 'Αναπαραγωγή προσομοίωσης'),
    imported: tr('Imported observations', 'Εισαγόμενες παρατηρήσεις'),
    measured: tr('Measured observations', 'Μετρήσεις'),
  }
  const parameterNames = {
    output: tr('Heat pump output', 'Θερμική ισχύς αντλίας'), cop: tr('Heat pump efficiency (COP)', 'Απόδοση αντλίας (COP)'),
    sensorRecovery: tr('Warm-up rate from one tank sensor', 'Ρυθμός θέρμανσης από έναν αισθητήρα'),
    loss: tr('Tank heat loss', 'Απώλειες δοχείου'), solar: tr('Solar gain', 'Κέρδος από τον συλλέκτη'),
    solarWeather: tr('Solar gain by weather and tank temperature', 'Ηλιακό κέρδος ανάλογα με τον καιρό και τη θερμοκρασία του δοχείου'),
    solarSensor: tr('Solar warm-up from one tank sensor', 'Ηλιακή θέρμανση από έναν αισθητήρα'),
    resistance: tr('Heat retained from the electric heater', 'Θερμότητα από την αντίσταση'),
    recovery: tr('Heat used per draw', 'Θερμότητα ανά κατανάλωση'), startup: tr('Heat pump startup', 'Εκκίνηση αντλίας'),
  }
  const active = summary.parameters.filter((parameter) => parameter.active)
  const firstDay = active.some((parameter) => parameter.firstDay)
  const firstDayPump = active.some(({ firstDay, id }) => firstDay && (id === 'output' || id === 'cop' || id === 'sensorRecovery'))
  const solarSamples = summary.parameters.filter(({ id }) => id === 'solarWeather' || id === 'solarSensor')
    .reduce((total, { samples }) => total + samples, 0)
  const submit = async () => {
    if (!file) return
    setRunning(true)
    setError(false)
    try {
      if (file.size > 2_000_000) throw new Error('Replay file too large')
      await importObservations(await file.text(), quality)
    } catch {
      setError(true)
    } finally {
      setRunning(false)
    }
  }
  return (
    <Panel title={tr('Thermal calibration', 'Θερμική βαθμονόμηση')} icon={<Activity size={20} />}>
      <p className="secondary__note">{summary.source ? `${source[summary.source]} · ${confidence[summary.confidence]}` : confidence.idle}</p>
      {summary.source && <>
        <dl className="secondary__reading">
          <div><dt>{tr('Replay records accepted', 'Αποδεκτές εγγραφές')}</dt><dd>{formatNumber(language, summary.accepted)}</dd></div>
          <div><dt>{tr('Rejected intervals', 'Απορριφθέντα διαστήματα')}</dt><dd>{formatNumber(language, summary.rejected)}</dd></div>
          {summary.loggedHours > 0 && <div>
            <dt>{tr('Logged observation hours', 'Ώρες καταγραφής')}</dt>
            <dd>{formatNumber(language, summary.loggedHours, 1)} h</dd>
          </div>}
          {solarSamples > 0 && <div>
            <dt>{tr('Solar learning intervals', 'Διαστήματα εκμάθησης ηλιακού')}</dt>
            <dd>{formatNumber(language, solarSamples)}</dd>
          </div>}
          {summary.baselineMaeC !== null && <div>
            <dt>{tr('Replay mean absolute temperature error', 'Μέσο απόλυτο σφάλμα στην αναπαραγωγή')}</dt>
            <dd>{formatNumber(language, summary.baselineMaeC, 2)}°C → {summary.adaptiveMaeC === null ? '—' : `${formatNumber(language, summary.adaptiveMaeC, 2)}°C`}</dd>
          </div>}
        </dl>
        <p className="secondary__note">{summary.eligible
          ? tr('Supported adjustments are in use for this equipment.', 'Εφαρμόζονται οι τεκμηριωμένες διορθώσεις για αυτόν τον εξοπλισμό.')
          : tr('Replay is available for accuracy checks. Household predictions use the initial model until calibration has enough support.', 'Η αναπαραγωγή βοηθά στον έλεγχο ακρίβειας. Οι προβλέψεις χρησιμοποιούν το αρχικό μοντέλο μέχρι να τεκμηριωθεί η βαθμονόμηση.')}</p>
        {firstDay && <p className="secondary__note" role="status">{tr(
          'First 24 hours assessed.', 'Ολοκληρώθηκε η αξιολόγηση του πρώτου 24ώρου.',
        )}{firstDayPump && ` ${tr(
          'Early heat pump estimates have the most influence under temperatures observed in the log.',
          'Οι αρχικές εκτιμήσεις της αντλίας έχουν μεγαλύτερη βαρύτητα στις θερμοκρασίες που καταγράφηκαν.',
        )}`}</p>}
        {active.length > 0 && <details className="secondary__disclosure">
          <summary>{tr('Applied model adjustments', 'Διορθώσεις που εφαρμόζονται')}</summary>
          <dl className="secondary__reading secondary__disclosure-content">
            {active.map(({ id, factor, samples }) => <div key={id}>
              <dt>{parameterNames[id]}</dt><dd>{id === 'solarWeather' || id === 'solarSensor'
                ? tr(`${formatNumber(language, samples)} intervals`, `${formatNumber(language, samples)} διαστήματα`)
                : `${factor > 1 ? '+' : ''}${formatNumber(language, (factor - 1) * 100, 1)}%`}</dd>
            </div>)}
          </dl>
        </details>}
      </>}
      <details className="secondary__disclosure">
        <summary>{tr('Import a replay file', 'Εισαγωγή αρχείου αναπαραγωγής')}</summary>
        <div className="secondary__disclosure-content secondary__stack">
          <SelectField title={tr('Data origin', 'Προέλευση δεδομένων')} value={quality} onChange={setQuality}
            options={[{ value: 'imported', label: source.imported }, { value: 'simulated', label: source.simulated }]} />
          <label className="secondary__field">
            <span>{tr('Observations (CSV or JSON)', 'Παρατηρήσεις (CSV ή JSON)')}</span>
            <input type="file" accept=".csv,.json,text/csv,application/json" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          <p className="secondary__note">{tr('Required columns', 'Απαιτούμενα πεδία')} <code className="import-columns">
            startAt, endAt, upperStartC, upperEndC, outdoorC, tiltedWm2, drawL, heatPumpMinutes, resistanceMinutes
          </code></p>
          <p className="secondary__note">{tr(
            'With one sensor, use upperStartC and upperEndC. Add lowerStartC and lowerEndC for tank heat estimates, and heatPumpElectricityKWh for heat pump efficiency (COP). Solar learning uses intervals with no hot water draw and both auxiliary heaters off.',
            'Με έναν αισθητήρα, βάλε τις μετρήσεις στα upperStartC και upperEndC. Πρόσθεσε lowerStartC και lowerEndC για εκτίμηση της θερμότητας στο δοχείο και heatPumpElectricityKWh για την απόδοση της αντλίας (COP). Η εκμάθηση του ηλιακού χρησιμοποιεί διαστήματα χωρίς κατανάλωση ζεστού νερού, με την αντλία και την αντίσταση σβηστές.',
          )}</p>
          <button type="button" className="button" disabled={!file || running || !!presetId} onClick={() => { void submit() }}>
            {running ? tr('Validating replay…', 'Έλεγχος αναπαραγωγής…') : tr('Run calibration replay', 'Εκτέλεση βαθμονόμησης')}
          </button>
          {presetId && <p className="secondary__note">{tr('Return to the household to calibrate its model.', 'Επιστρέψτε στο νοικοκυριό για βαθμονόμηση του μοντέλου του.')}</p>}
          {error && <p className="secondary__error" role="alert">{tr('The replay file could not be validated. Check the columns, values and timestamps.', 'Το αρχείο δεν ήταν έγκυρο. Ελέγξτε τα πεδία, τις τιμές και τις χρονικές σημάνσεις.')}</p>}
        </div>
      </details>
      {summary.source && (confirm
        ? <div className="secondary__row">
          <button type="button" className="button" onClick={() => { resetLearning(); setConfirm(false) }}>{tr('Clear this calibration', 'Διαγραφή βαθμονόμησης')}</button>
          <button type="button" className="text-button" onClick={() => setConfirm(false)}>{tr('Keep it', 'Διατήρηση')}</button>
        </div>
        : <button type="button" className="text-button" disabled={running || !!presetId} onClick={() => setConfirm(true)}>{tr('Reset calibration', 'Επαναφορά βαθμονόμησης')}</button>)}
    </Panel>
  )
}

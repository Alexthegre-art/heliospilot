import { useEffect, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { Language } from '../app/types'
import type { BoxDecision } from '../hardware/boxDecision'
import { number, planReason } from '../localization/app'
import { Panel } from '../screens/secondaryUI'

type Entry = BoxDecision & { outcome?: { at: number; tankC: number } }

export function BoxDecisionHistory({ language, timeZone }: { language: Language; timeZone: string }) {
  const [history, setHistory] = useState<Entry[]>()
  const [unavailable, setUnavailable] = useState(false)
  const [limit, setLimit] = useState(8)
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const date = new Intl.DateTimeFormat(language, { timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const format = (at?: number | null) => at == null ? '—' : date.format(at)
  const temperature = (value: number | null) => value === null ? '—' : `${number(language, value, 1)}°C`

  useEffect(() => {
    const lifetime = new AbortController()
    async function read() {
      try {
        const reply = await fetch('/api/admin/decisions', { cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(6000)]) })
        if (!reply.ok) throw new Error('Decision history unavailable')
        const entries = await reply.json() as Entry[]
        if (!lifetime.signal.aborted) {
          setHistory(entries)
          setUnavailable(false)
        }
      } catch {
        if (!lifetime.signal.aborted) setUnavailable(true)
      }
    }
    void read()
    const timer = window.setInterval(() => { void read() }, 60_000)
    return () => { lifetime.abort(); window.clearInterval(timer) }
  }, [])

  const states = {
    setup: tr('Waiting for setup', 'Αναμονή ρύθμισης'),
    temperature: tr('Waiting for a tank reading', 'Αναμονή μέτρησης δοχείου'),
    forecast: tr('Waiting for a forecast', 'Αναμονή πρόγνωσης'),
    unavailable: tr('Planning temporarily unavailable', 'Προσωρινή αδυναμία σχεδιασμού'),
  }
  const strategies = {
    configured: tr('Used the enabled heating sources.', 'Υπολογίστηκαν οι ενεργές πηγές θέρμανσης.'),
    'pump-solar': tr('The plan covers the target with the resistance excluded, even under the adverse forecast.',
      'Το πλάνο καλύπτει τον στόχο με την αντίσταση εκτός, ακόμη και στη δυσμενή πρόγνωση.'),
    'resistance-improves': tr('Allowing the resistance improved forecast target coverage.',
      'Το πλάνο με διαθέσιμη αντίσταση βελτίωσε την προβλεπόμενη κάλυψη του στόχου.'),
    'resistance-no-improvement': tr('The plan with resistance did not improve forecast target coverage.',
      'Η προσθήκη αντίστασης δεν βελτίωσε την προβλεπόμενη κάλυψη του στόχου.'),
  }
  const blocks = {
    approval: tr('Automatic pump control unavailable', 'Ο αυτόματος έλεγχος αντλίας δεν είναι ενεργός'),
    'quiet-hours': tr('Pump quiet hours', 'Ώρες παύσης αντλίας'),
    'target-mismatch': tr('Pump setpoint differs from the schedule', 'Άλλος στόχος στην αντλία και στο πρόγραμμα'),
    'device-unavailable': tr('Pump setting unavailable', 'Μη διαθέσιμη κατάσταση αντλίας'),
    'tank-limit': tr('Target exceeds the tank limit', 'Στόχος πάνω από το όριο δοχείου'),
  }
  return <Panel title={tr('Decision history', 'Ιστορικό αποφάσεων')} icon={<CalendarClock size={20} />}>
    {unavailable && <p role="status">{tr('Decision history is currently unavailable.', 'Το ιστορικό αποφάσεων δεν είναι διαθέσιμο αυτή τη στιγμή.')}</p>}
    {!history && !unavailable && <p role="status">{tr('Loading decisions…', 'Φόρτωση αποφάσεων…')}</p>}
    {history?.length === 0 && <p>{tr('The box has not recorded its first decision yet.', 'Το box περιμένει την πρώτη απόφαση για καταγραφή.')}</p>}
    {history?.slice(0, limit).map(({ at, state, plan, outcome }) => {
      if (!plan) return <p key={at}>{format(at)} · {state === 'planned' ? states.unavailable : states[state]}</p>
      const selected = [plan.pumpNow ? tr('Heat pump', 'Αντλία') : '', plan.relayNow ? tr('Resistance', 'Αντίσταση') : ''].filter(Boolean).join(' + ')
      return <details className="decision" key={at} id={`box-decision-${at}`}>
        <summary>{format(at)} · {selected || tr('Wait', 'Αναμονή')}</summary>
        <div className="decision-content">
          <p>{planReason(language, plan.reason)} {strategies[plan.strategy]}</p>
          {plan.pumpBlock && <p>{blocks[plan.pumpBlock]}.</p>}
          {plan.relayOnlyFallback && <p>{tr('The box also evaluated a resistance-only backup for this interval.', 'Το box εξέτασε και εφεδρικό πλάνο μόνο με αντίσταση για αυτό το διάστημα.')}</p>}
          <dl className="secondary__reading">
            <div><dt>{tr('Measured tank', 'Μέτρηση δοχείου')}</dt><dd>{temperature(plan.tankC)}</dd></div>
            <div><dt>{tr('Hot-water target', 'Στόχος ζεστού νερού')}</dt><dd>{temperature(plan.targetC)} · {format(plan.targetAt)}</dd></div>
            <div><dt>{tr('Proposed pump / resistance', 'Προτεινόμενη αντλία / αντίσταση')}</dt><dd>{format(plan.firstPumpAt)} / {format(plan.firstRelayAt)}</dd></div>
            <div><dt>{tr('Forecast used', 'Πρόγνωση που χρησιμοποιήθηκε')}</dt><dd>{format(plan.forecastAt)} · {temperature(plan.outdoorC)}</dd></div>
            <div><dt>{tr('Estimated solar heat before target', 'Εκτίμηση ηλιακής θέρμανσης πριν τον στόχο')}</dt><dd>≈ {number(language, plan.solarBeforeTargetKWh, 1)} kWh</dd></div>
            <div><dt>{tr('Solar observations used', 'Ώρες μέτρησης για τον ηλιακό')}</dt><dd>{plan.solarSamples}</dd></div>
            {plan.pumpLearning && <div><dt>{tr('Heating response samples', 'Δείγματα απόκρισης αντλίας')}</dt><dd>{plan.pumpLearning.samples}</dd></div>}
            <div><dt>{tr('Target prediction · expected / adverse', 'Πρόβλεψη στον στόχο · βασικό / δυσμενές')}</dt><dd>{temperature(plan.expectedC)} / {temperature(plan.adverseC)}</dd></div>
            {outcome && <div><dt>{tr('Measured at target time', 'Μέτρηση στην ώρα στόχου')}</dt><dd>{temperature(outcome.tankC)} · {format(outcome.at)}</dd></div>}
          </dl>
        </div>
      </details>
    })}
    {history && history.length > limit && <button className="button secondary__button" type="button" onClick={() => setLimit(limit + 16)}>
      {tr('Earlier decisions', 'Παλαιότερες αποφάσεις')}
    </button>}
  </Panel>
}

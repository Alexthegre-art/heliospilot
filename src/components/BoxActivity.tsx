import { Activity } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Language } from '../app/types'
import { Panel } from '../screens/secondaryUI'

type Event = { at: number; device: 'pump' | 'relay' } & (
  { kind: 'command'; status: number; confirmed: boolean } |
  { kind: 'reading'; enabled: boolean; origin?: 'heliopilot' | 'unknown'; tankC?: number | null }
)

export function BoxActivity({ language, timeZone }: { language: Language; timeZone: string }) {
  const [events, setEvents] = useState<Event[]>()
  const [unavailable, setUnavailable] = useState(false)
  const tr = (en: string, el: string) => language === 'el' ? el : en

  useEffect(() => {
    const lifetime = new AbortController()
    async function read() {
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(6000)])
        const reply = await fetch('/api/admin/activity', { cache: 'no-store', signal })
        if (!reply.ok) throw new Error('Box activity unavailable')
        const data = await reply.json() as Event[]
        if (lifetime.signal.aborted) return
        setEvents(data)
        setUnavailable(false)
      } catch {
        if (!lifetime.signal.aborted) setUnavailable(true)
      }
    }
    void read()
    const interval = window.setInterval(() => { void read() }, 60_000)
    return () => { lifetime.abort(); window.clearInterval(interval) }
  }, [])

  const time = new Intl.DateTimeFormat(language, { timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return <Panel title={tr('Box activity · last 24 hours', 'Δραστηριότητα box · τελευταίο 24ωρο')} icon={<Activity size={20} />}>
    {unavailable && <p role="status">{tr('The box activity is currently unavailable.', 'Το ιστορικό του box δεν είναι διαθέσιμο αυτή τη στιγμή.')}</p>}
    {!events && !unavailable && <p role="status">{tr('Loading activity…', 'Φόρτωση ιστορικού…')}</p>}
    {events?.length === 0 && <p>{tr('No recorded changes yet.', 'Δεν έχουν καταγραφεί αλλαγές ακόμη.')}</p>}
    {events && events.length > 0 && <dl className="secondary__reading">
      {events.map((event, index) => {
        const device = event.device === 'pump' ? tr('Hot water (heat pump)', 'Ζεστό νερό (αντλία)') : tr('Resistance', 'Αντίσταση')
        const result = event.kind === 'command'
          ? event.confirmed ? tr('HelioPilot · start confirmed', 'HelioPilot · επιβεβαιωμένη έναρξη')
            : tr('HelioPilot · start request without confirmation', 'HelioPilot · αίτημα έναρξης χωρίς επιβεβαίωση')
          : event.enabled ? tr('Device reported on', 'Η συσκευή ανέφερε ενεργοποίηση')
            : tr('Device reported off', 'Η συσκευή ανέφερε απενεργοποίηση')
        const origin = event.kind === 'reading' && event.enabled && (event.origin === 'heliopilot'
          ? 'HelioPilot' : tr('Unknown source · possible manual or external control', 'Άγνωστη προέλευση · πιθανός χειροκίνητος ή εξωτερικός έλεγχος'))
        return <div key={`${event.at}-${event.device}-${event.kind}-${index}`}>
          <dt>{time.format(event.at)} · {device}</dt>
          <dd>{result}{origin && ` · ${origin}`}{event.kind === 'reading' && event.tankC != null && ` · ${event.tankC}°C`}</dd>
        </div>
      })}
    </dl>}
    <p className="secondary__note">{tr('The heat pump reports its hot-water setting. Compressor runtime is unavailable.', 'Η αντλία αναφέρει την κατάσταση ζεστού νερού χρήσης. Δεν υπάρχει μέτρηση λειτουργίας του συμπιεστή.')}</p>
  </Panel>
}

import { CirclePause } from 'lucide-react'
import { useState } from 'react'
import type { Language } from '../app/types'
import type { ControllerReading } from '../hardware/controllerStatus'
import type { HotWaterPause } from '../hardware/hotWaterPause'
import { Panel } from '../screens/secondaryUI'

export function TodayHotWaterPause({ language, timeZone, reading }: {
  language: Language; timeZone: string; reading: ControllerReading | null
}) {
  const [submitted, setSubmitted] = useState<HotWaterPause>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const pause = [reading?.hotWaterPause, submitted].find(entry => entry && entry.until > Date.now())
  const date = new Intl.DateTimeFormat(language, { timeZone, day: 'numeric', month: 'numeric' })

  async function stop() {
    setSaving(true)
    setFailed(false)
    try {
      const response = await fetch('/api/admin/hot-water-pause', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(9000) })
      if (!response.ok) throw new Error('Hot water pause unavailable')
      setSubmitted(await response.json() as HotWaterPause)
    } catch { setFailed(true) } finally { setSaving(false) }
  }

  return <Panel title={tr('Hot water today', 'Ζεστό νερό σήμερα')} icon={<CirclePause size={20} />}>
    {pause ? <div role="status" className="secondary__stack">
      <strong>{tr('Paused until midnight', 'Παύση μέχρι τα μεσάνυχτα')} · {date.format(pause.until - 1)}</strong>
      <span>{pause.pumpStopped ? tr('Hot-water mode off', 'ΖΝΧ αντλίας κλειστό') : tr('Waiting for heat pump', 'Αναμονή επιβεβαίωσης αντλίας')}</span>
      <span>{pause.relayStopped ? tr('Resistance off', 'Αντίσταση κλειστή') : tr('Waiting for resistance', 'Αναμονή επιβεβαίωσης αντίστασης')}</span>
    </div> : <>
      <p className="secondary__note">{tr('Stops the heat pump’s hot-water mode and the resistance. Automatic heating resumes with tomorrow’s schedule.',
        'Κλείνει το ΖΝΧ της αντλίας και την αντίσταση. Η αυτόματη θέρμανση συνεχίζει με το πρόγραμμα της επόμενης ημέρας.')}</p>
      <div><button type="button" className="button secondary__button" disabled={saving} onClick={() => void stop()}>
        {saving ? tr('Pausing…', 'Παύση…') : tr('Baths finished today', 'Τελείωσαν τα μπάνια σήμερα')}
      </button></div>
      {failed && <p role="status">{tr('The box has not confirmed the pause yet.', 'Το box δεν έχει επιβεβαιώσει ακόμη την παύση.')}</p>}
    </>}
  </Panel>
}

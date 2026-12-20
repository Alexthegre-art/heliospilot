import { Server } from 'lucide-react'
import type { Language } from '../app/types'
import type { ControllerReading } from '../hardware/controllerStatus'
import { Panel } from '../screens/secondaryUI'

export function LocalControllerStatus({ language, reading }: { language: Language; reading: ControllerReading | null }) {
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const unavailable = tr('No current reading', 'Δεν υπάρχει πρόσφατη μέτρηση')
  const status = reading?.status === 'live' && typeof reading.enabled === 'boolean'
    ? reading.enabled ? tr('Relay ON', 'Ρελέ ανοιχτό (ON)') : tr('Relay OFF', 'Ρελέ κλειστό (OFF)')
    : reading?.status === 'unconfigured' ? tr('Relay setup pending', 'Εκκρεμεί η ρύθμιση του ρελέ')
      : reading?.status === 'invalid-configuration' ? tr('Check the local relay settings', 'Ελέγξτε τις τοπικές ρυθμίσεις του ρελέ')
        : unavailable
  const pump = reading?.heatPump
  const pumpStatus = pump?.status === 'unconfigured' ? tr('Pairing pending', 'Εκκρεμεί η σύνδεση')
    : pump?.status === 'invalid-configuration' ? tr('Check iLetComfort settings', 'Ελέγξτε τις ρυθμίσεις iLetComfort')
      : unavailable
  const temperature = (value: number | null) => value === null ? unavailable : `${value} °C`
  return <Panel title={tr('Local controller', 'Τοπικός ελεγκτής')} icon={<Server size={20} />}>
    {(!reading || reading.status === 'unconfigured' || pump?.status === 'unconfigured') &&
      <p className="secondary__note">{tr(
        'For live readings, configure a Tuya LAN relay or iLetComfort KJRH-120F in the server’s .env file and restart with pnpm start. See .env.example for the required fields.',
        'Για ζωντανές μετρήσεις, ρυθμίστε το ρελέ Tuya LAN ή την αντλία iLetComfort KJRH-120F στο αρχείο .env του server και επανεκκινήστε με pnpm start. Τα πεδία υπάρχουν στο .env.example.',
      )}</p>}
    <dl className="secondary__reading">
      <div><dt>{tr('Water heater', 'Θερμοσίφωνας')}</dt><dd>{status}</dd></div>
      {pump?.status === 'live' ? <>
        <div><dt>{tr('Heat pump tank', 'Δοχείο αντλίας θερμότητας')}</dt><dd>{temperature(pump.tankC)}</dd></div>
        <div><dt>{tr('Hot water target', 'Στόχος ζεστού νερού')}</dt><dd>{temperature(pump.targetC)}</dd></div>
        <div><dt>{tr('Hot water setting (DHW)', 'Ρύθμιση ζεστού νερού (DHW)')}</dt><dd>{pump.dhwEnabled === null
          ? unavailable : pump.dhwEnabled ? tr('Enabled', 'Ενεργή') : tr('Disabled', 'Ανενεργή')}</dd></div>
      </> : pump && <div><dt>{tr('iLetComfort heat pump', 'Αντλία iLetComfort')}</dt><dd>{pumpStatus}</dd></div>}
    </dl>
  </Panel>
}

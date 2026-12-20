import type { Language } from '../app/types'
import type { DemandWindow } from '../core/types'
import { DayPicker, NumberField, TimeField } from '../screens/secondaryUI'
import { label, localized } from '../screens/secondaryText'

export function TemperatureWindowFields({ language, window, change }: {
  language: Language
  window: DemandWindow
  change: (patch: Partial<DemandWindow>) => void
}) {
  const title = localized(language, 'Target water temperature (°C)', 'Στόχος θερμοκρασίας νερού (°C)')
  return (
    <div className="temperature-window-fields">
      <DayPicker language={language} days={window.days} onChange={(days) => change({ days })} />
      <div className="secondary__grid temperature-hours">
        <TimeField language={language} title={label(language, 'from')} value={window.start} onChange={(start) => change({ start })} />
        <TimeField language={language} title={label(language, 'to')} value={window.end} onChange={(end) => change({ end })} midnightAllowed />
      </div>
      {window.targetC === undefined
        ? <button type="button" className="button" onClick={() => change({ targetC: 55 })}>
          {localized(language, 'Add a temperature target', 'Προσθήκη στόχου θερμοκρασίας')}
        </button>
        : <NumberField title={title} value={window.targetC} min={25} max={90} onChange={(targetC) => change({ targetC })} />}
      {window.start === window.end && <p className="secondary__note">{localized(language, 'Choose different start and end times.', 'Επιλέξτε διαφορετική ώρα έναρξης και λήξης.')}</p>}
    </div>
  )
}

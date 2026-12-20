import { useMemo, useState } from 'react'
import type { ShellProps } from '../app/types'
import { dayKey, endOfDay, startOfDay, STEP_MS } from '../core'
import { efficiencyGroups, projectAnnualHeatingCost, summarizeHeatingCycles } from '../core/cost'
import type { EfficiencyDimension } from '../core/cost'
import { formatDate, formatMoney, formatNumber, formatTime, localized } from '../screens/secondaryText'
import { SelectField } from '../screens/secondaryUI'

export function PerformanceHistory({ language, config, samples, history }: Pick<ShellProps, 'language' | 'config' | 'samples' | 'history'>) {
  const [dimension, setDimension] = useState<EfficiencyDimension>('outdoor')
  const tz = config.location.timeZone
  const tr = (en: string, el: string) => localized(language, en, el)
  const cycles = useMemo(() => summarizeHeatingCycles(samples), [samples])
  const groups = useMemo(() => efficiencyGroups(samples), [samples])
  const annual = useMemo(() => {
    const coverage = new Map<string, { first: number; count: number }>()
    for (const sample of new Map(samples.map((item) => [item.at, item])).values()) {
      if (sample.costEUR === undefined) continue
      const start = sample.at - STEP_MS
      const day = dayKey(start, tz)
      const entry = coverage.get(day) ?? { first: start, count: 0 }
      entry.first = Math.min(entry.first, start)
      entry.count += 1
      coverage.set(day, entry)
    }
    return projectAnnualHeatingCost([...coverage].flatMap(([day, entry]) => {
      const expected = (endOfDay(entry.first, tz) - startOfDay(entry.first, tz)) / STEP_MS
      return entry.count === expected && history[day] ? [history[day].costEUR] : []
    }))
  }, [samples, history, tz])
  const options: { value: EfficiencyDimension; label: string }[] = [
    { value: 'outdoor', label: tr('Outdoor temperature', 'Εξωτερική θερμοκρασία') },
    { value: 'water', label: tr('Tank temperature', 'Θερμοκρασία δοχείου') },
    { value: 'target', label: tr('Target temperature', 'Στόχος θερμοκρασίας') },
    { value: 'hour', label: tr('Time of day', 'Ώρα ημέρας') },
  ]
  const visible = groups.filter((group) => group.dimension === dimension)
  const maximum = Math.max(1, ...visible.map((group) => group.cop))
  const money = (value: number) => formatMoney(language, Math.round(value))
  const n = (value: number, precision = 0) => formatNumber(language, value, precision)
  return (
    <details className="secondary__disclosure">
      <summary>{tr('Heating cycles and efficiency', 'Κύκλοι θέρμανσης και απόδοση')}</summary>
      <div className="secondary__disclosure-content secondary__stack">
        <p className="secondary__note">{tr('Simulated history', 'Ιστορικό προσομοίωσης')}</p>
        <dl className="secondary__reading">
          <div><dt>{tr('Annual heating cost projection', 'Ετήσια προβολή κόστους θέρμανσης')}</dt>
            <dd>{annual ? money(annual.estimatedEUR) : tr('Needs seven complete days', 'Χρειάζονται επτά πλήρεις ημέρες')}</dd></div>
          {annual && <div>
            <dt>{tr('Range from daily variation', 'Εύρος από ημερήσια διακύμανση')}</dt>
            <dd>{money(annual.lowEUR)}–{money(annual.highEUR)} · {annual.samples} {tr('days', 'ημέρες')}</dd>
          </div>}
        </dl>
        {annual && <p className="secondary__note">{tr('Extrapolated from recorded days. Seasonal conditions may differ.', 'Προβολή από καταγεγραμμένες ημέρες. Οι εποχικές συνθήκες μπορεί να διαφέρουν.')}</p>}
        {cycles.length > 0 && <>
          <h3>{tr('Recent heating cycles', 'Πρόσφατοι κύκλοι θέρμανσης')}</h3>
          <dl className="secondary__reading">
            {cycles.slice(-8).reverse().map(({ from, to, electricityKWh, costEUR }) => <div key={from}>
              <dt>{formatDate(language, tz, from)} · {formatTime(language, tz, from)} · {n((to - from) / 60_000)} min</dt>
              <dd>{n(electricityKWh, 2)} kWh{costEUR !== null && ` · ${formatMoney(language, costEUR)}`}</dd>
            </div>)}
          </dl>
        </>}
        <SelectField title={tr('Heat pump efficiency by', 'Απόδοση αντλίας θερμότητας ανά')} value={dimension} onChange={setDimension} options={options} />
        {visible.length > 0 ? <div className="secondary__bars">
          {visible.map(({ from, to, cop, samples: count }) => <div key={from}>
            <span>{dimension === 'hour' ? `${String(from).padStart(2, '0')}:00–${String(to).padStart(2, '0')}:00` : `${n(from)}–${n(to)}°C`}</span>
            <strong>COP {n(cop, 1)} · {count} {tr('intervals', 'διαστήματα')}</strong>
            <i aria-hidden="true" style={{ width: `${cop / maximum * 100}%`, background: 'var(--success)' }} />
          </div>)}
        </div> : <p className="secondary__note">{tr('Run a heating cycle to see performance here.', 'Εκτελέστε έναν κύκλο θέρμανσης για να δείτε την απόδοση.')}</p>}
      </div>
    </details>
  )
}

import { useState } from 'react'
import type { Language } from '../app/types'
import type { TariffConfig } from '../core/types'
import { getWholesaleRates, parseTariffFile } from '../core/cost'
import { formatNumber, localized } from '../screens/secondaryText'
import { NumberField, SelectField } from '../screens/secondaryUI'

const markets = ['GR', 'DE-LU', 'FR', 'IT-North', 'ES', 'NL', 'PT'] as const
type Market = typeof markets[number]

export function TariffData({ language, tariff, onChange, at }: {
  language: Language
  tariff: TariffConfig
  onChange: (tariff: TariffConfig) => void
  at: number
}) {
  const [market, setMarket] = useState<Market>('GR')
  const [status, setStatus] = useState<'idle' | 'loading' | 'input-error' | 'network-error'>('idle')
  const tr = (en: string, el: string) => localized(language, en, el)
  const source = tariff.intervalProvenance
  const installRetail = async (file: File) => {
    setStatus('loading')
    try {
      if (file.size > 2_000_000) throw new Error('Tariff file too large')
      const intervals = parseTariffFile(await file.text())
      onChange({ ...tariff, intervals, intervalSource: 'imported-retail', intervalProvenance: undefined })
      setStatus('idle')
    } catch {
      setStatus('input-error')
    }
  }
  const installWholesale = async () => {
    setStatus('loading')
    try {
      const start = Math.floor(at / 3_600_000) * 3_600_000
      const rates = await getWholesaleRates(market, start, start + 48 * 3_600_000)
      onChange({
        ...tariff, intervals: rates.intervals, intervalSource: 'wholesale-indexed',
        intervalProvenance: { url: rates.sourceURL, licenseURL: rates.licenseURL, retrievedAt: rates.retrievedAt, market },
      })
      setStatus('idle')
    } catch {
      setStatus('network-error')
    }
  }
  return (
    <div className="secondary__stack">
      <NumberField title={tr('Variable charges (€/kWh)', 'Μεταβλητές χρεώσεις (€/kWh)')} value={tariff.variableEURPerKWh ?? 0}
        min={0} max={5} step={.001} onChange={(variableEURPerKWh) => onChange({ ...tariff, variableEURPerKWh })} />
      {tariff.intervals && tariff.intervals.length > 0 && <div className="secondary__stack">
        <p className="secondary__note" role="status">
          {tariff.intervalSource === 'imported-retail' ? tr('Imported retail prices', 'Εισαγόμενες λιανικές τιμές') : tr('Wholesale-indexed estimate', 'Εκτίμηση βάσει τιμής χονδρικής')}
          {' · '}{formatNumber(language, tariff.intervals.length)} {tr('periods', 'περίοδοι')}
        </p>
        {source && <p className="secondary__note">
          {source.market} · <a href={source.url} target="_blank" rel="noreferrer">Energy-Charts</a>{' · '}
          <a href={source.licenseURL} target="_blank" rel="noreferrer">{tr('Data terms', 'Όροι δεδομένων')}</a>
        </p>}
        <button type="button" className="text-button" disabled={status === 'loading'}
          onClick={() => onChange({ ...tariff, intervals: undefined, intervalSource: undefined, intervalProvenance: undefined })}>
          {tr('Clear imported rates', 'Εκκαθάριση εισαγόμενων τιμών')}
        </button>
      </div>}
      <label className="secondary__field">
        <span>{tr('Import retail prices (CSV or JSON)', 'Εισαγωγή λιανικών τιμών (CSV ή JSON)')}</span>
        <input type="file" accept=".csv,.json,text/csv,application/json" disabled={status === 'loading'}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void installRetail(file)
          }} />
      </label>
      <p className="secondary__note"><code className="import-columns">startAt, endAt, rateEURPerKWh</code> · {tr('Use timestamps with an offset.', 'Χρησιμοποιήστε χρονικές σημάνσεις με ζώνη ώρας.')}</p>
      <details className="secondary__disclosure">
        <summary>{tr('Wholesale price research', 'Έρευνα τιμών χονδρικής')}</summary>
        <div className="secondary__disclosure-content secondary__stack">
          <p className="secondary__note">{tr('Private-use market data estimates an indexed rate. Your retail contract and variable charges can differ.', 'Τα δεδομένα αγοράς για ιδιωτική χρήση εκτιμούν μια τιμή με δείκτη. Το συμβόλαιο και οι μεταβλητές χρεώσεις σας μπορεί να διαφέρουν.')}</p>
          <SelectField title={tr('Market zone', 'Ζώνη αγοράς')} value={market} onChange={setMarket} options={markets.map((value) => ({ value, label: value }))} />
          <button type="button" className="button" disabled={status === 'loading'} onClick={() => { void installWholesale() }}>
            {tr('Use wholesale-indexed estimate', 'Χρήση εκτίμησης βάσει χονδρικής')}
          </button>
        </div>
      </details>
      {status === 'loading' && <p className="secondary__note" role="status">{tr('Loading prices…', 'Φόρτωση τιμών…')}</p>}
      {status === 'input-error' && <p className="secondary__error" role="alert">{tr('The tariff file has invalid or overlapping periods.', 'Το αρχείο έχει μη έγκυρες ή επικαλυπτόμενες περιόδους.')}</p>}
      {status === 'network-error' && <p className="secondary__error" role="alert">{tr('Prices are unavailable for this period. Your existing tariff is still used.', 'Οι τιμές δεν είναι διαθέσιμες για αυτήν την περίοδο. Χρησιμοποιείται η υπάρχουσα χρέωση.')}</p>}
    </div>
  )
}

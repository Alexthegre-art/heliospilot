import { useState } from 'react'
import type { Language } from '../app/types'
import type { HardwareProfile, HardwareSpecifications } from '../hardware/types'
import { researchHeatPump } from '../hardware'
import { formatNumber, localized, locale } from '../screens/secondaryText'

const terms: Record<keyof HardwareSpecifications, [string, string, string?]> = {
  ratedOutputKW: ['Rated thermal output', 'Ονομαστική θερμική ισχύς', 'kW'],
  ratedInputKW: ['Rated electrical input', 'Ονομαστική ηλεκτρική ισχύς', 'kW'],
  minInputKW: ['Minimum electrical input', 'Ελάχιστη ηλεκτρική ισχύς', 'kW'],
  maxInputKW: ['Maximum electrical input', 'Μέγιστη ηλεκτρική ισχύς', 'kW'],
  minOutputKW: ['Minimum thermal output', 'Ελάχιστη θερμική ισχύς', 'kW'],
  maxOutputKW: ['Maximum thermal output', 'Μέγιστη θερμική ισχύς', 'kW'],
  minOutdoorC: ['Minimum outdoor temperature', 'Ελάχιστη εξωτερική θερμοκρασία', '°C'],
  maxOutdoorC: ['Maximum outdoor temperature', 'Μέγιστη εξωτερική θερμοκρασία', '°C'],
  maxWaterC: ['Maximum water temperature', 'Μέγιστη θερμοκρασία νερού', '°C'],
  minOnMinutes: ['Minimum runtime', 'Ελάχιστη διάρκεια λειτουργίας', 'min'],
  minOffMinutes: ['Minimum resting time', 'Ελάχιστος χρόνος ανάπαυσης', 'min'],
  standbyInputKW: ['Standby power', 'Ισχύς αναμονής', 'kW'],
  separateAuxInputKW: ['Separate auxiliary input', 'Πρόσθετη βοηθητική ισχύς', 'kW'],
  builtInHeaterKW: ['Built-in electric heater', 'Ενσωματωμένη αντίσταση', 'kW'],
  scop: ['Seasonal COP', 'Εποχιακό COP'],
  efficiencyClass: ['Efficiency class', 'Κλάση απόδοσης'],
  modulation: ['Compressor modulation', 'Ρύθμιση συμπιεστή'],
  defrost: ['Defrost', 'Απόψυξη'],
  domesticHotWater: ['Domestic hot water', 'Ζεστό νερό χρήσης'],
  operatingRestrictions: ['Operating restrictions', 'Περιορισμοί λειτουργίας'],
}

export function HardwareEvidence({ language, profile, onUpdate }: {
  language: Language
  profile: HardwareProfile
  onUpdate: (profile: HardwareProfile) => void
}) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'cached' | 'error'>('idle')
  const tr = (en: string, el: string) => localized(language, en, el)
  const confidence = (level: string) => level === 'high' ? tr('High', 'Υψηλή') : level === 'medium' ? tr('Medium', 'Μεσαία') : tr('Low', 'Χαμηλή')
  const n = (value: number | undefined, unit?: string) => value === undefined ? '—' : `${formatNumber(language, value, 2)}${unit ? ` ${unit}` : ''}`
  const date = (value: string) => new Intl.DateTimeFormat(locale(language), { dateStyle: 'medium' }).format(new Date(value))
  const source = (id: string) => profile.sources.find((value) => value.id === id)
  const refresh = async () => {
    setStatus('loading')
    try {
      const current = await researchHeatPump(profile, { force: true })
      if (current.retrievedAt === profile.retrievedAt) setStatus('cached')
      else {
        onUpdate(current)
        setStatus('success')
      }
    } catch {
      setStatus('error')
    }
  }
  return (
    <details className="secondary__disclosure">
      <summary>{tr('Specifications and sources', 'Προδιαγραφές και πηγές')}</summary>
      <div className="secondary__disclosure-content secondary__stack">
        <p className="secondary__note">{tr('Profile confidence', 'Αξιοπιστία προφίλ')} · {confidence(profile.confidence)} · {date(profile.retrievedAt)}</p>
        <dl className="secondary__reading">
          {(Object.keys(terms) as (keyof HardwareSpecifications)[]).map((key) => {
            const specification = profile.specs[key]
            if (!specification) return null
            const [english, greek, unit] = terms[key]
            const reference = source(specification.sourceId)
            return <div key={key}><dt>{tr(english, greek)}{specification.condition && <small className="technical-condition">{specification.condition}</small>}</dt>
              <dd>{typeof specification.value === 'number' ? n(specification.value, unit) : specification.value}{reference && <> · <a href={reference.url} target="_blank" rel="noreferrer" title={reference.title}>{confidence(specification.confidence)}</a></>}</dd>
            </div>
          })}
        </dl>
        {profile.points.length > 0 && <details className="secondary__disclosure">
          <summary>{tr('Operating points', 'Σημεία λειτουργίας')} · {profile.points.length}</summary>
          <ul className="evidence-list secondary__disclosure-content">
            {profile.points.map((point, index) => <li key={index}>
              <strong>A{n(point.outdoorC)}/W{n(point.waterC)}</strong>{' · '}
              {n(point.outputKW, 'kWₜₕ')} · {n(point.inputKW, 'kWₑₗ')} · COP {n(point.cop)}{' · '}
              {point.method === 'published' ? tr('Published', 'Δημοσιευμένο') : tr('Research estimate', 'Ερευνητική εκτίμηση')}
            </li>)}
          </ul>
        </details>}
        {profile.missing.length > 0 && <p className="secondary__note">
          {tr('Fields with no supported value', 'Πεδία χωρίς τεκμηριωμένη τιμή')} · {profile.missing.map((field) => terms[field as keyof HardwareSpecifications] ? tr(...terms[field as keyof HardwareSpecifications].slice(0, 2) as [string, string]) : field).join(', ')}
        </p>}
        {profile.assumptions.length > 0 && <ul className="evidence-list">{profile.assumptions.map((item) => <li key={item}>{item}</li>)}</ul>}
        {profile.conflicts && profile.conflicts.length > 0 && <p className="secondary__note">{tr('Conflicting source values were resolved by source priority.', 'Οι διαφορές μεταξύ πηγών επιλύθηκαν με βάση την προτεραιότητα της πηγής.')}</p>}
        <ul className="evidence-list">
          {profile.sources.map((item) => <li key={item.id}>
            <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
            {item.publishedAt && <> · {date(item.publishedAt)}</>}
          </li>)}
        </ul>
        <button type="button" className="button" disabled={status === 'loading'} onClick={() => { void refresh() }}>
          {status === 'loading' ? tr('Checking sources…', 'Έλεγχος πηγών…') : tr('Refresh equipment profile', 'Ενημέρωση προφίλ εξοπλισμού')}
        </button>
        {status === 'success' && <p role="status" className="secondary__note">{tr('Equipment profile updated.', 'Το προφίλ ενημερώθηκε.')}</p>}
        {status === 'cached' && <p role="status" className="secondary__note">{tr('Using the existing cached profile.', 'Χρησιμοποιείται το αποθηκευμένο προφίλ.')}</p>}
        {status === 'error' && <p role="alert" className="secondary__error">{tr('Profile refresh is unavailable.', 'Η ενημέρωση προφίλ δεν είναι διαθέσιμη.')}</p>}
      </div>
    </details>
  )
}

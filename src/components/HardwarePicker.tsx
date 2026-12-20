import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Check, LoaderCircle, Search } from 'lucide-react'
import type { Language } from '../app/types'
import type { HeatPumpConfig } from '../core/types'
import { researchHeatPump, searchHeatPumps } from '../hardware'
import type { HardwareCandidate, HardwareProfile } from '../hardware/types'
import { localized } from '../screens/secondaryText'

interface Props {
  language: Language
  equipment: HeatPumpConfig
  onSelect: (profile: HardwareProfile) => void
  onPending: (name: string) => void
}

export function HardwarePicker({ language, equipment, onSelect, onPending }: Props) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<HardwareCandidate[]>([])
  const [status, setStatus] = useState<'idle' | 'looking' | 'matches' | 'unavailable'>('idle')
  const [loading, setLoading] = useState<string | null>(null)
  const [active, setActive] = useState(-1)
  const [expanded, setExpanded] = useState(true)
  const lookup = useRef<AbortController | null>(null)
  const listId = useId()
  const researchId = useId()
  const tr = (en: string, el: string) => localized(language, en, el)
  const selected = equipment.profile
  const term = query.trim()

  useEffect(() => {
    if (term.length < 3 || !expanded) return
    const controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      setStatus('looking')
      try {
        const found = await searchHeatPumps(term, { signal: controller.signal })
        if (!controller.signal.aborted) {
          setMatches(found)
          setStatus('matches')
        }
      } catch {
        if (!controller.signal.aborted) {
          setMatches([])
          setStatus('unavailable')
        }
      }
    }, 250)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [term, expanded])

  useEffect(() => () => lookup.current?.abort(), [])

  async function pick(candidate: HardwareCandidate) {
    lookup.current?.abort()
    const controller = new AbortController()
    lookup.current = controller
    setLoading(candidate.id)
    try {
      const profile = await researchHeatPump(candidate, { signal: controller.signal })
      if (!controller.signal.aborted) {
        onSelect(profile)
        setQuery('')
        setMatches([])
        setStatus('idle')
        setExpanded(false)
      }
    } catch {
      if (!controller.signal.aborted) setStatus('unavailable')
    } finally {
      if (!controller.signal.aborted) setLoading(null)
    }
  }

  const showResults = expanded && term.length >= 3 && matches.length > 0
  return (
    <div className="hardware-picker">
      {selected && <div className="equipment-selection">
        <span className="equipment-mark"><Check size={16} aria-hidden="true" /></span>
        <div><strong>{selected.manufacturer} {selected.model}</strong><small>{equipment.enabled
          ? tr('Researched equipment profile', 'Προφίλ από τεχνικές πηγές')
          : tr('Found · operating data unavailable', 'Βρέθηκε · χωρίς στοιχεία λειτουργίας')}</small></div>
        <a href={selected.sourceUrl} target="_blank" rel="noreferrer" aria-label={tr('Open equipment source', 'Άνοιγμα πηγής εξοπλισμού')}><ArrowUpRight size={17} /></a>
      </div>}
      {!selected && equipment.modelReference && <div className="equipment-selection equipment-selection--pending">
        <span className="equipment-mark"><Search size={16} aria-hidden="true" /></span>
        <div><strong>{equipment.modelReference}</strong><small>{tr('Specifications unavailable · heat pump excluded from estimates', 'Χωρίς διαθέσιμες προδιαγραφές · η αντλία εξαιρείται από τις εκτιμήσεις')}</small></div>
      </div>}
      <label className="secondary__field" htmlFor={researchId}>
        <span>{selected || equipment.modelReference ? tr('Find another model', 'Αναζήτηση άλλου μοντέλου') : tr('Heat pump make and model', 'Κατασκευαστής και μοντέλο αντλίας')}</span>
        <div className="hardware-search">
          <Search size={18} aria-hidden="true" />
          <input id={researchId} type="search" role="combobox" autoComplete="off" maxLength={100}
            aria-autocomplete="list" aria-expanded={showResults} aria-controls={listId}
            aria-activedescendant={showResults && active >= 0 ? `${listId}-${active}` : undefined}
            placeholder={tr('Brand and model code', 'Μάρκα και κωδικός')}
            value={query} onFocus={() => setExpanded(true)} onChange={(event) => {
              lookup.current?.abort()
              setLoading(null)
              setMatches([])
              setStatus('idle')
              setQuery(event.target.value)
              setExpanded(true)
              setActive(-1)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { setExpanded(false); return }
              if (!showResults) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setActive((index) => event.key === 'ArrowDown' ? Math.min(matches.length - 1, index + 1) : Math.max(0, index - 1))
              } else if (event.key === 'Enter' && active >= 0) {
                event.preventDefault()
                void pick(matches[active])
              }
            }} />
          {(status === 'looking' || loading) && <LoaderCircle className="progress-spin" size={17} aria-hidden="true" />}
        </div>
      </label>
      <ul className="hardware-results" id={listId} role="listbox" aria-label={tr('Matching heat pumps', 'Αντλίες που ταιριάζουν')} hidden={!showResults}>
        {matches.map((candidate, index) => (
          <li key={candidate.id} role="presentation">
            <button type="button" id={`${listId}-${index}`} role="option" aria-selected={active === index || loading === candidate.id}
              disabled={loading !== null} onClick={() => { void pick(candidate) }}>
              <span><strong>{candidate.manufacturer} {candidate.model}</strong>{candidate.range && <small>{candidate.range}</small>}</span>
              <ArrowDownRight size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {expanded && term.length >= 3 && <div className="hardware-feedback" role="status">
        {loading ? tr('Retrieving specifications…', 'Ανάκτηση προδιαγραφών…')
          : status === 'looking' ? tr('Looking for equipment…', 'Αναζήτηση εξοπλισμού…')
          : status === 'unavailable' ? tr('Research is unavailable for this search.', 'Η έρευνα δεν είναι διαθέσιμη για αυτήν την αναζήτηση.')
          : status === 'matches' && matches.length === 0 ? tr('No matching model found.', 'Δεν βρέθηκε αντίστοιχο μοντέλο.') : null}
      </div>}
      {expanded && term.length >= 3 && (status === 'unavailable' || status === 'matches' && matches.length === 0) && (
        <button type="button" className="button" onClick={() => {
          onPending(term)
          setQuery('')
          setExpanded(false)
          setStatus('idle')
        }}>{tr('Keep this exact model name', 'Διατήρηση αυτού του ονόματος μοντέλου')}</button>
      )}
    </div>
  )
}

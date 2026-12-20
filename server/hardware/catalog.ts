import { createHash } from 'node:crypto'
import type { HardwareCandidate, HardwarePerformancePoint, HardwareSource, HardwareSpec, HardwareSpecifications } from '../../src/hardware/types.ts'

export const HPLIB_URL = 'https://raw.githubusercontent.com/FZJ-IEK3-VSA/hplib/main/hplib/hplib_database.csv'
export const HPLIB_PROJECT = 'https://github.com/FZJ-IEK3-VSA/hplib'
export const PANASONIC_DATASHEET = 'https://cdn.aircon.panasonic.eu/uploads/IE/Catalogues/PIR_AQ_J_GEN_MONOBLOC_HP_20.pdf'

export interface ExtractedHardware {
  source: HardwareSource
  specs: HardwareSpecifications
  points: HardwarePerformancePoint[]
}

export const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '')

export const manufacturerCandidates: HardwareCandidate[] = ['05', '07', '09'].map((capacity) => ({
  id: `panasonic-wh-mdc${capacity}j3e5`,
  manufacturer: 'Panasonic',
  model: `WH-MDC${capacity}J3E5`,
  range: 'Aquarea High Performance Monobloc J',
  sourceUrl: `${PANASONIC_DATASHEET}#page=7`,
}))

function csvRecords(csv: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') { cell += '"'; index += 1 }
      else if (quoted || cell.length === 0) quoted = !quoted
      else cell += character
    } else if (character === ',' && !quoted) {
      row.push(cell)
      cell = ''
    } else if (character === '\n' && !quoted) {
      row.push(cell.replace(/\r$/, ''))
      rows.push(row)
      row = []
      cell = ''
    } else cell += character
  }
  if (row.length || cell.length) rows.push([...row, cell])
  return rows
}

export interface CatalogEntry {
  candidate: HardwareCandidate
  fields: Record<string, string>
}

function certificationDate(value: string) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : undefined
}

export function parseHplib(csv: string): CatalogEntry[] {
  const [header, ...rows] = csvRecords(csv.replace(/^\uFEFF/, ''))
  if (!header || !['Manufacturer', 'Model', 'Titel', 'Type'].every((name) => header.includes(name))) throw new Error('Unrecognized HPLib catalog schema')
  const entries = new Map<string, CatalogEntry>()
  for (const row of rows) {
    if (row.length !== header.length) continue
    const fields = Object.fromEntries(header.map((name, index) => [name, row[index].trim()]))
    if (fields.Type !== 'Outdoor Air/Water' || !fields.Manufacturer || normalize(fields.Titel).length < 3 || /generic/i.test(fields.Titel)) continue
    const key = normalize(fields.Manufacturer) + '/' + normalize(fields.Titel)
    const existing = entries.get(key)
    if (existing && (certificationDate(existing.fields.Date) ?? '') >= (certificationDate(fields.Date) ?? '')) continue
    const id = 'hplib-' + createHash('sha256').update(key).digest('hex').slice(0, 20)
    entries.set(key, {
      fields, candidate: { id, manufacturer: fields.Manufacturer, model: fields.Titel, range: fields.Model, sourceUrl: HPLIB_PROJECT },
    })
  }
  return [...entries.values()]
}

const stopWords = new Set(['heat', 'pump', 'heatpump', 'air', 'water', 'model', 'datasheet', 'monoblock', 'monobloc'])
export function searchCatalog(query: string, candidates: HardwareCandidate[]) {
  const words = query.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/)
    .filter((term) => term && !stopWords.has(term))
  const packed = words.join('')
  if (packed.length < 3) return []
  const scores = candidates.flatMap((candidate) => {
    const model = normalize(candidate.model)
    const full = normalize(`${candidate.manufacturer} ${candidate.range ?? ''} ${candidate.model}`)
    const exact = packed === model || packed === normalize(candidate.manufacturer) + model
    const fullModel = packed.includes(model) && model.length >= 5
    const substring = model.includes(packed)
    if (!exact && !fullModel && !substring && !words.every((word) => full.includes(word))) return []
    return [{ candidate, score: (exact ? 100 : fullModel ? 70 : substring ? 30 : 10) + (candidate.id.startsWith('hplib-') ? 0 : 1) }]
  })
  const seen = new Set<string>()
  return scores.sort((a, b) => b.score - a.score || a.candidate.model.length - b.candidate.model.length).flatMap(({ candidate }) => {
    const identity = normalize(candidate.model)
    if (seen.has(identity)) return []
    seen.add(identity)
    return [candidate]
  }).slice(0, 12)
}

export function numberIn(value: string | undefined) {
  if (!value || !/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value.trim())) return undefined
  const parsed = Number(value.trim().replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : undefined
}

type ValueBounds = [min: number, max: number]
export function sourced(value: number | undefined, sourceId: string, range: ValueBounds, condition?: string): HardwareSpec | undefined {
  if (value === undefined || !Number.isFinite(value) || value < range[0] || value > range[1]) return undefined
  return { value, sourceId, condition, confidence: sourceId === 'hplib' ? 'medium' : 'high' }
}

export function extractHplib(entry: CatalogEntry, retrievedAt: string): ExtractedHardware {
  const fields = entry.fields
  const value = (name: string) => numberIn(fields[name])
  const power = (name: string) => {
    const watts = value(name)
    return watts === undefined ? undefined : watts / 1000
  }
  const numeric = (n: number | undefined, range: ValueBounds, condition?: string) => sourced(n, 'hplib', range, condition)
  const modulation = fields.Subtype === 'Regulated' ? 'inverter' : fields.Subtype === 'On-Off' ? 'on-off' : undefined
  const specs: HardwareSpecifications = {
    ratedOutputKW: numeric(power('P_th_h_ref [W]'), [.1, 200], 'A-7/W52 medium-temperature reference'),
    ratedInputKW: numeric(power('P_el_h_ref [W]'), [.02, 200], 'A-7/W52 medium-temperature reference'),
    maxWaterC: numeric(value('Max. water heating temperature [°C]'), [35, 95], 'EN 14825 operating limit'),
    minOutdoorC: numeric(value('Tolerance temperature [°C]'), [-40, 0], 'EN 14825 tolerance temperature'),
    standbyInputKW: numeric(power('PSB [W]'), [0, .6], 'EN 14825 standby mode'),
    builtInHeaterKW: numeric(value('Power heating rod medium T [kW]'), [.01, 50], 'EN 14825 supplementary heater in medium-temperature application'),
    scop: numeric(value('SCOP'), [1, 10], 'EN 14825 space-heating seasonal value'),
    modulation: modulation ? { value: modulation, sourceId: 'hplib', confidence: 'medium', condition: 'Published regulated/on-off classification' } : undefined,
  }
  const points: HardwarePerformancePoint[] = []
  const inputRef = power('P_el_h_ref [W]')
  const thermalRef = power('P_th_h_ref [W]')
  const copRef = value('COP_ref')
  if (inputRef && thermalRef && copRef && copRef >= 1 && copRef <= 10) {
    points.push({ outdoorC: -7, waterC: 52, outputKW: thermalRef, inputKW: inputRef, cop: copRef, sourceId: 'hplib', method: 'published' })
  }
  const electrical = ['p1_P_el_h [1/°C]', 'p2_P_el_h [1/°C]', 'p3_P_el_h [-]', 'p4_P_el_h [1/°C]'].map(value)
  const copFit = [1, 2, 3, 4].map((index) => value(`p${index}_COP [-]`))
  if (inputRef && electrical.every((term) => term !== undefined) && copFit.every((term) => term !== undefined)) {
    const [e1, e2, e3, e4] = electrical as number[]
    const [c1, c2, c3, c4] = copFit as number[]
    for (const outdoorC of [-7, 2, 7, 12]) {
      for (const waterC of [35, 45, 52]) {
        if (waterC > (specs.maxWaterC?.value ?? Infinity) || outdoorC < (specs.minOutdoorC?.value ?? -Infinity)) continue
        if (points.some((point) => point.outdoorC === outdoorC && point.waterC === waterC)) continue
        const cop = (c1 + c4) * outdoorC + c2 * waterC + c3
        const calculatedElectricKW = inputRef * ((e1 + e4) * outdoorC + e2 * waterC + e3)
        const inputKW = fields.Subtype === 'Regulated' ? Math.min(inputRef, calculatedElectricKW) : calculatedElectricKW
        const outputKW = cop * inputKW
        if (cop >= 1 && cop <= 9 && inputKW > .02 && inputKW <= 200 && outputKW <= 250) {
          points.push({ outdoorC, waterC, outputKW, inputKW, cop, sourceId: 'hplib', method: 'regression' })
        }
      }
    }
  }
  return {
    specs, points, source: {
      id: 'hplib', title: 'Forschungszentrum Jülich HPLib · Heat Pump KEYMARK-derived dataset',
      kind: 'research', url: HPLIB_PROJECT, retrievedAt, publishedAt: certificationDate(fields.Date),
    },
  }
}

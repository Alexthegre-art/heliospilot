import { STEP_MS } from './config'
import { importNumber, importTimestamp, readRecords } from './importData'
import type { TariffConfig, TariffInterval } from './types'

export function electricityCostEUR(energyKWh: number, rateEURPerKWh: number): number {
  return energyKWh * rateEURPerKWh
}

export function tariffAdjustments(tariff: TariffConfig): number {
  return tariff.variableEURPerKWh ?? 0
}

/** Explicit, non-overlapping UTC tariff intervals take precedence over recurring bands. */
export function rateOverrideAt(tariff: TariffConfig, at: number): number | undefined {
  const intervals = tariff.intervals
  if (!intervals?.length) return undefined
  let left = 0
  let right = intervals.length
  while (left < right) {
    const index = (left + right) >>> 1
    if (intervals[index].startAt <= at) left = index + 1
    else right = index
  }
  const candidate = intervals[left - 1]
  return candidate && at < candidate.endAt ? candidate.rateEURPerKWh : undefined
}

function normalizeTariffs(rows: Record<string, unknown>[]): TariffInterval[] {
  const intervals = rows.map((row) => {
    const startAt = importTimestamp(row.startAt)
    const endAt = importTimestamp(row.endAt)
    const rateEURPerKWh = importNumber(row.rateEURPerKWh, -10, 10)
    if (startAt % 60_000 || endAt % 60_000 || endAt <= startAt) throw new Error('Tariff intervals must end after their start and use minute boundaries')
    return { startAt, endAt, rateEURPerKWh }
  }).sort((a, b) => a.startAt - b.startAt)
  intervals.forEach((value, index) => {
    if (index && intervals[index - 1].endAt > value.startAt) throw new Error('Tariff intervals overlap')
  })
  return intervals
}

export function parseTariffFile(text: string): TariffInterval[] {
  return normalizeTariffs(readRecords(text))
}

export interface WholesaleRates {
  intervals: TariffInterval[]
  biddingZone: string
  retrievedAt: number
  sourceURL: string
  licenseURL: string
}

export async function getWholesaleRates(biddingZone: string, startAt: number, endAt: number, signal?: AbortSignal): Promise<WholesaleRates> {
  const query = new URLSearchParams({ zone: biddingZone, start: String(startAt), end: String(endAt) })
  const response = await fetch(`/api/tariff/wholesale?${query}`, { signal })
  if (!response.ok) throw new Error('Wholesale prices are currently unavailable')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object') throw new Error('Invalid wholesale price response')
  const data = body as Record<string, unknown>
  if (!Array.isArray(data.intervals) || !data.intervals.length || data.intervals.length > 800 || data.biddingZone !== biddingZone
    || data.sourceURL !== 'https://www.energy-charts.info/' || data.licenseURL !== 'https://api.energy-charts.info/#/prices/price_price_get') {
    throw new Error('Invalid wholesale price response')
  }
  const intervals = normalizeTariffs(data.intervals)
  return {
    intervals, biddingZone, retrievedAt: importTimestamp(data.retrievedAt),
    sourceURL: data.sourceURL, licenseURL: data.licenseURL,
  }
}

export interface CycleSample {
  /** End of an elapsed 15 minute simulation interval. */
  at: number
  electricityKWh: number
  costEUR?: number
  heatPumpHours: number
  resistanceHours?: number
}

export interface HeatingCycle {
  from: number
  to: number
  electricityKWh: number
  costEUR: number | null
  heatPumpHours: number
  resistanceHours: number
}

export function summarizeHeatingCycles(samples: readonly CycleSample[]): HeatingCycle[] {
  // When simulation is rewound, the latest record at each timestamp is authoritative.
  const unique = new Map(samples.map((sample) => [sample.at, sample]))
  const ordered = [...unique.values()].sort((a, b) => a.at - b.at)
  const cycles: HeatingCycle[] = []
  for (const sample of ordered) {
    const from = sample.at - STEP_MS
    const resistanceHours = sample.resistanceHours ?? 0
    if (sample.heatPumpHours <= 0 && resistanceHours <= 0) continue
    const prior = cycles.at(-1)
    if (prior?.to === from) {
      prior.to = sample.at
      prior.electricityKWh += sample.electricityKWh
      prior.costEUR = prior.costEUR !== null && sample.costEUR !== undefined ? prior.costEUR + sample.costEUR : null
      prior.heatPumpHours += sample.heatPumpHours
      prior.resistanceHours += resistanceHours
    } else {
      cycles.push({
        from, to: sample.at, electricityKWh: sample.electricityKWh, costEUR: sample.costEUR ?? null,
        heatPumpHours: sample.heatPumpHours, resistanceHours,
      })
    }
  }
  return cycles
}

export interface EfficiencySample {
  at: number
  heatPumpThermalKWh?: number
  heatPumpElectricityKWh?: number
  outdoorC?: number
  waterC?: number
  targetC?: number
  localHour?: number
}

export type EfficiencyDimension = 'outdoor' | 'water' | 'target' | 'hour'

export interface EfficiencyGroup {
  dimension: EfficiencyDimension
  from: number
  to: number
  cop: number
  thermalKWh: number
  electricityKWh: number
  samples: number
}

export function efficiencyGroups(samples: readonly EfficiencySample[]): EfficiencyGroup[] {
  const groups = new Map<string, EfficiencyGroup>()
  for (const sample of new Map(samples.map((value) => [value.at, value])).values()) {
    const { heatPumpThermalKWh, heatPumpElectricityKWh } = sample
    if (heatPumpThermalKWh === undefined || heatPumpElectricityKWh === undefined || !(heatPumpThermalKWh > 0) || !(heatPumpElectricityKWh > 0)) continue
    const dimensions: [EfficiencyDimension, number | undefined, number][] = [
      ['outdoor', sample.outdoorC, 5], ['water', sample.waterC, 5], ['target', sample.targetC, 5], ['hour', sample.localHour, 4],
    ]
    for (const [dimension, value, size] of dimensions) {
      if (value === undefined || !Number.isFinite(value)) continue
      const from = Math.floor(value / size) * size
      const key = `${dimension}:${from}`
      const group = groups.get(key) ?? { dimension, from, to: from + size, cop: 0, thermalKWh: 0, electricityKWh: 0, samples: 0 }
      group.thermalKWh += heatPumpThermalKWh
      group.electricityKWh += heatPumpElectricityKWh
      group.samples += 1
      group.cop = group.thermalKWh / group.electricityKWh
      groups.set(key, group)
    }
  }
  return [...groups.values()].sort((a, b) => a.dimension.localeCompare(b.dimension) || a.from - b.from)
}

/** Exploratory annual run-rate from comparable complete days. The bounds are empirical, not a forecast guarantee. */
export function projectAnnualHeatingCost(completedDayCosts: readonly number[]) {
  const costs = completedDayCosts.filter(Number.isFinite).sort((a, b) => a - b)
  if (costs.length < 7) return null
  const percentile = (fraction: number) => costs[Math.round(fraction * (costs.length - 1))] * 365
  return { estimatedEUR: costs.reduce((total, cost) => total + cost, 0) / costs.length * 365, lowEUR: percentile(.1), highEUR: percentile(.9), samples: costs.length }
}

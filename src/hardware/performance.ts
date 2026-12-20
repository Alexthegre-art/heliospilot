import type { HeatPumpConfig } from '../core/types'
import type { HardwarePerformancePoint, HardwareProfile } from './types'

interface Condition {
  outputKW: number
  inputKW: number
}

interface RatedCondition extends Condition {
  outdoorC: number
  waterC: number
  published: boolean
}

type SurfaceRow = [outdoorC: number, points: RatedCondition[]]
const surfaces = new WeakMap<HardwareProfile, SurfaceRow[]>()
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

function rated(point: HardwarePerformancePoint): RatedCondition | null {
  const { outdoorC, waterC, outputKW, inputKW, cop } = point
  const output = outputKW ?? (inputKW !== undefined && cop !== undefined ? inputKW * cop : undefined)
  const input = inputKW ?? (outputKW !== undefined && cop ? outputKW / cop : undefined)
  if (output === undefined || input === undefined || ![outdoorC, waterC, output, input].every(Number.isFinite)
    || output <= 0 || input <= 0 || output / input < 1 || output / input > 12) return null
  return { outdoorC, waterC, outputKW: output, inputKW: input, published: point.method === 'published' }
}

function surface(profile: HardwareProfile): SurfaceRow[] {
  const cached = surfaces.get(profile)
  if (cached) return cached
  const grouped = new Map<number, RatedCondition[]>()
  for (const point of profile.points) {
    const sample = rated(point)
    if (!sample) continue
    const group = grouped.get(sample.outdoorC) ?? []
    if (group.some((entry) => entry.waterC === sample.waterC)) continue
    group.push(sample)
    grouped.set(sample.outdoorC, group)
  }
  const result = Array.from(grouped).sort(([a], [b]) => a - b)
  for (const [, points] of result) points.sort((a, b) => a.waterC - b.waterC)
  surfaces.set(profile, result)
  return result
}

function interpolate(low: Condition, high: Condition, fraction: number): Condition {
  return { outputKW: low.outputKW + (high.outputKW - low.outputKW) * fraction, inputKW: low.inputKW + (high.inputKW - low.inputKW) * fraction }
}

function envelope<T>(points: T[], getValue: (point: T) => number, target: number): { low: T; high: T; fraction: number } {
  const index = points.findIndex((point) => getValue(point) >= target)
  if (index < 0) return { low: points[points.length - 1], high: points[points.length - 1], fraction: 0 }
  const high = points[index]
  const low = points[Math.max(0, index - 1)]
  return high === low ? { low, high, fraction: 0 } : { low, high, fraction: (target - getValue(low)) / (getValue(high) - getValue(low)) }
}

function waterCondition(samples: RatedCondition[], waterC: number) {
  const pair = envelope(samples, (point) => point.waterC, waterC)
  const condition = interpolate(pair.low, pair.high, pair.fraction)
  const outside = Math.max(0, samples[0].waterC - waterC, waterC - samples[samples.length - 1].waterC)
  return {
    ...condition,
    published: pair.low.published && pair.high.published,
    outside,
    hotter: Math.max(0, waterC - samples[samples.length - 1].waterC),
  }
}

export function profilePerformance(profile: HardwareProfile, outdoorC: number, waterC: number) {
  const rows = surface(profile)
  if (rows.length === 0) return null
  const pair = envelope(rows, ([temperature]) => temperature, outdoorC)
  const low = waterCondition(pair.low[1], waterC)
  const high = pair.low === pair.high ? low : waterCondition(pair.high[1], waterC)
  const condition = interpolate(low, high, pair.fraction)
  const outsideA = Math.max(0, rows[0][0] - outdoorC, outdoorC - rows[rows.length - 1][0])
  const outside = outsideA + Math.max(low.outside, high.outside)
  // Bracket uncovered conditions without assuming that warm weather or cooler supply
  // unlocks performance above the strongest available point.
  const coldOrHot = Math.max(0, rows[0][0] - outdoorC) + Math.max(low.hotter, high.hotter)
  const derating = clamp(1 - coldOrHot * .0175, .6, 1)
  const outputKW = condition.outputKW * derating
  // Separate an estimate envelope from the published points; it is not a test result.
  const uncertainty = clamp((low.published && high.published ? .08 : .18) + outside * .006, .08, .45)
  return { outputKW, inputKW: condition.inputKW, cop: Math.max(1, outputKW / condition.inputKW), uncertainty }
}

export function applyHardwareProfile(original: HeatPumpConfig, profile: HardwareProfile): HeatPumpConfig {
  const { specs } = profile
  const supported = profilePerformance(profile, 7, 55)
  const sampledCapacity = Math.max(0, ...profile.points.flatMap((point) => rated(point)?.outputKW ?? []))
  const same = original.profile?.id === profile.id
  return {
    ...original,
    enabled: supported !== null,
    profile,
    modelReference: undefined,
    calibration: same ? original.calibration : undefined,
    nominalInputKW: specs.ratedInputKW?.value ?? supported?.inputKW ?? original.nominalInputKW,
    nominalOutputKW: specs.ratedOutputKW?.value ?? supported?.outputKW ?? original.nominalOutputKW,
    maxOutputKW: specs.maxOutputKW?.value ?? (sampledCapacity || original.maxOutputKW),
    minOutdoorC: specs.minOutdoorC?.value ?? -5,
    maxOutdoorC: specs.maxOutdoorC?.value ?? 35,
    maxWaterC: specs.maxWaterC?.value ?? 55,
    minOnMinutes: specs.minOnMinutes?.value ?? 30,
    minOffMinutes: specs.minOffMinutes?.value ?? 30,
  }
}

import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clamp, WATER_KWH_PER_L_K } from '../src/core/config'
import { heatPumpThermal } from '../src/core/physics'
import { dayKey } from '../src/core/time'
import type { Config, WeatherHour } from '../src/core/types'

const minute = 60_000
const block = 30 * minute
const hour = 2 * block
const day = 24 * hour
const date = (at: number) => new Date(at).toISOString().slice(0, 10)
const initialFactor = .65

type Reading = { at: number; heatPump?: { tankC: number | null; targetC: number | null; dhwEnabled: boolean }; relay?: { enabled: boolean } }
type PumpReading = { at: number; tankC: number; targetC: number }
type Observation = { at: number; until?: number; factor: number; risePerHour: number }
type History = { key: string; observations: Observation[] }

function activeReading({ at, heatPump, relay }: Reading): PumpReading | undefined {
  if (!Number.isFinite(at) || relay?.enabled !== false || heatPump?.dhwEnabled !== true) return
  const { tankC, targetC } = heatPump
  if (tankC == null || targetC == null || !Number.isFinite(tankC) || !Number.isFinite(targetC) || tankC >= targetC - 2) return
  return { at, tankC, targetC }
}

function continuous(before: PumpReading, after: PumpReading) {
  return after.at > before.at && after.at - before.at <= 2 * minute && after.targetC === before.targetC && after.tankC >= before.tankC
}

function observeRun(config: Config, rows: PumpReading[], forecast: WeatherHour[]): Observation | undefined {
  const first = rows[0], last = rows.at(-1)
  if (!first || !last || rows.length < 22 || last.at - first.at < 20 * minute || last.tankC - first.tankC < 1) return
  let modeledKWh = 0
  let start = first.at
  const duration = last.at - first.at
  for (const weather of forecast) {
    if (weather.at + hour <= start) continue
    if (weather.at > start || weather.tiltedWm2 > 25) return
    const end = Math.min(last.at, weather.at + hour)
    const tankC = first.tankC + (last.tankC - first.tankC) * ((start + end) / 2 - first.at) / duration
    modeledKWh += heatPumpThermal(config.heatPump, tankC, weather).powerKW * (end - start) / hour
    start = end
    if (end === last.at) break
  }
  if (start !== last.at) return
  const rise = last.tankC - first.tankC
  const factor = rise * config.tank.capacityL * WATER_KWH_PER_L_K / modeledKWh
  if (!Number.isFinite(factor) || factor < .15 || factor > 1.4) return
  return { at: first.at, until: last.at, factor, risePerHour: rise * hour / duration }
}

export function pumpObservation(config: Config, rows: Reading[], forecast: WeatherHour[]): Observation | undefined {
  const run: PumpReading[] = []
  for (const row of rows) {
    const reading = activeReading(row)
    if (!reading || (run.length && !continuous(run.at(-1)!, reading))) return
    run.push(reading)
  }
  return observeRun(config, run, forecast)
}

function scanRuns(config: Config, rows: Reading[], forecast: WeatherHour[], known: Observation[], now: number) {
  const points: Observation[] = []
  let run: PumpReading[] = []
  for (const row of rows) {
    if (row.at > now) break
    const alreadyUsed = known.some(point => row.at >= point.at && row.at <= (point.until ?? point.at + block))
    const reading = alreadyUsed ? undefined : activeReading(row)
    const start = run[0]
    if (start && (!reading || !continuous(run.at(-1)!, reading) || row.at - start.at > block)) {
      const observed = observeRun(config, run, forecast)
      if (observed) points.push(observed)
      run = []
    }
    if (reading) run.push(reading)
  }
  const final = run[0] && now - run[0].at >= block ? observeRun(config, run, forecast) : undefined
  if (final) points.push(final)
  return points
}

function fit(points: Observation[], timeZone: string) {
  const factors = points.map(point => point.factor).sort((a, b) => a - b)
  const middle = Math.floor(factors.length / 2)
  const median = factors.length % 2 ? factors[middle] : ((factors[middle - 1] ?? initialFactor) + (factors[middle] ?? initialFactor)) / 2
  const days = new Set(points.map(point => dayKey(point.at, timeZone))).size
  const weight = Math.min(.8, factors.length / 20, days * .2)
  return initialFactor + weight * (clamp(median, .4, .9) - initialFactor)
}

export function summarizePumpLearning(observations: Observation[], now: number, timeZone: string) {
  const latest = observations.at(-1)
  const latestDay = latest ? dayKey(latest.at, timeZone) : undefined
  const today = dayKey(now, timeZone)
  const heldOut = observations.filter(point => dayKey(point.at, timeZone) === latestDay)
  const earlier = observations.slice(0, observations.length - heldOut.length)
  const earlierFactor = fit(earlier, timeZone)
  const error = (factor: number) => heldOut.reduce((sum, point) =>
    sum + Math.abs(point.risePerHour * (factor / point.factor - 1)), 0) / heldOut.length
  const validation = earlier.length >= 4 && heldOut.length >= 2 ? {
    samples: heldOut.length, baselineErrorCPerHour: error(initialFactor), learnedErrorCPerHour: error(earlierFactor),
  } : undefined
  const factor = validation && validation.learnedErrorCPerHour > validation.baselineErrorCPerHour
    ? initialFactor : fit(observations, timeZone)
  return { factor, samples: observations.length, samplesToday: today === latestDay ? heldOut.length : 0,
    lastObservationAt: latest?.at, lastRisePerHour: latest?.risePerHour, validation }
}

export function createBoxPumpLearning(directory: string) {
  const file = join(directory, 'pump-learning.json')
  let state: History | undefined
  let nextCheck = 0
  return async (config: Config, forecast: WeatherHour[], now: number) => {
    const key = JSON.stringify([config.location, config.tank.capacityL, config.heatPump])
    if (state?.key !== key) {
      try { state = JSON.parse(await readFile(file, 'utf8')) } catch { state = undefined }
      if (state?.key !== key) state = { key, observations: [] }
      nextCheck = 0
    }
    if (now >= nextCheck && config.heatPump.enabled && forecast.length) {
      nextCheck = now + block
      const current = state.observations.filter(point => point.at > now - 30 * day && point.at <= now)
      const after = Math.max(forecast[0].at, now - 2 * day)
      const rows = new Map<number, Reading>()
      for (const dateKey of new Set([date(after), date(now - day), date(now)].filter(value => value >= date(after)))) {
        try {
          const text = await readFile(join(directory, 'telemetry', dateKey + '.jsonl'), 'utf8')
          for (const line of text.split('\n')) {
            if (!line) continue
            let row: Reading
            try { row = JSON.parse(line) } catch { continue }
            if (row && Number.isFinite(row.at) && row.at >= after && row.at <= now) rows.set(row.at, row)
          }
        } catch { /* Missing logs do not change the estimate. */ }
      }
      current.push(...scanRuns(config, [...rows.values()].sort((a, b) => a.at - b.at), forecast, current, now))
      if (JSON.stringify(current) !== JSON.stringify(state.observations)) {
        const learned = { key, observations: current.sort((a, b) => a.at - b.at).slice(-180) }
        try {
          await writeFile(file + '.new', JSON.stringify(learned), { mode: 0o600, flush: true })
          await rename(file + '.new', file)
          state = learned
        } catch { /* Retain the previous estimate until the log can be saved. */ }
      }
    }
    return summarizePumpLearning(state.observations, now, config.location.timeZone)
  }
}

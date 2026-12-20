import { readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clamp, WATER_KWH_PER_L_K } from '../src/core/config'
import { solarThermal, transferHeat } from '../src/core/physics'
import { dayKey, weatherAt } from '../src/core/time'
import type { LiveSolarEstimate } from '../src/hardware/boxPlannerStatus'
import type { Config, WeatherHour } from '../src/core/types'

const hourMs = 3_600_000
const dayMs = 24 * hourMs
const halfHourlyMinutes = 30
const minimumLight = 120
const centers = [240, 475, 750]
type Point = { at: number; radiation: number; ratio: number; riseC?: number }
type Learned = { geometry: string; points: Point[] }
type Row = { at: number; tankC: number | null; idle: boolean }

function parseRow(text: string): Row | null {
  try {
    const value = JSON.parse(text)
    if (!Number.isFinite(value.at)) return null
    return { at: value.at, tankC: Number.isFinite(value.heatPump?.tankC) ? value.heatPump.tankC : null,
      idle: value.heatPump?.dhwEnabled === false && value.relay?.enabled === false }
  } catch { return null }
}

const DateAt = (at: number) => new Date(at).toISOString().slice(0, 10)

async function satellite(config: Config, start: number, end: number) {
  const url = new URL('https://satellite-api.open-meteo.com/v1/archive')
  url.search = new URLSearchParams({
    latitude: String(config.location.latitude), longitude: String(config.location.longitude),
    hourly: 'global_tilted_irradiance', models: 'satellite_radiation_seamless', temporal_resolution: 'hourly',
    tilt: String(config.solar.tiltDeg), azimuth: String(config.solar.azimuthDeg - 180), timeformat: 'unixtime',
    start_date: DateAt(start), end_date: DateAt(end),
  }).toString()
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' })
  if (!response.ok) throw Error(`Solar archive HTTP ${response.status}`)
  const { hourly } = await response.json() as { hourly: { time: number[]; global_tilted_irradiance: (number | null)[] } }
  const series = new Map<number, number>()
  for (const [index, time] of hourly.time.entries()) {
    const radiation = hourly.global_tilted_irradiance[index]
    // Archive timestamps mark the end of each averaging interval.
    if (Number.isFinite(time) && typeof radiation === 'number' && radiation >= 0 && radiation <= 1600) {
      series.set(time * 1000 - hourMs, radiation)
    }
  }
  return series
}

export function solarObservation(config: Config, startAt: number, samples: Row[], weather: WeatherHour): Point | undefined {
  const start = samples[0]
  const end = samples.at(-1)
  if (!start || !end || samples.length < 45 || start.at - startAt > 180_000 || startAt + hourMs - end.at > 180_000 ||
    samples.some((sample, index) => !sample.idle || sample.tankC === null || (index > 0 &&
      (sample.at <= samples[index - 1].at || sample.at - samples[index - 1].at > 180_000 || sample.tankC < (samples[index - 1].tankC ?? 0))))) return
  const initialC = start.tankC!
  const finalC = end.tankC!
  const riseC = finalC - initialC
  const irradiance = weather.tiltedWm2 * config.solar.shading
  if (irradiance < minimumLight || finalC >= config.tank.maxC - 5) return

  const duration = (end.at - start.at) / hourMs
  const initial = { upperC: initialC, lowerC: initialC }
  const passive = transferHeat(config.tank, initial, duration).tank
  const expected = solarThermal({ ...config.solar, calibration: undefined, observedResponse: undefined }, passive, weather).powerKW * duration
  if (expected < .1) return
  const capacity = config.tank.capacityL * WATER_KWH_PER_L_K
  // A flat trace is informative when expected warming exceeds the sensor's resolution.
  if (riseC < 1 && expected < 1.5 * capacity) return
  const netWarmup = (finalC - passive.upperC) * capacity
  const ratio = netWarmup / expected
  // Whole-degree readings can introduce one degree of error in the measured rise.
  const uncertainty = Number.isInteger(initialC) && Number.isInteger(finalC) ? capacity / expected : 0
  if (ratio + uncertainty < .2 || ratio - uncertainty > 2.2) return
  return { at: startAt, radiation: irradiance, ratio: clamp(ratio, .2, 2.2), riseC }
}

export function solarResponse(points: Point[], timeZone = 'UTC') {
  return centers.flatMap((irradiance, index) => {
    const group = points.filter(({ radiation }) => index === (radiation < 350 ? 0 : radiation < 600 ? 1 : 2))
    if (!group.length) return []
    const calibrated = group.length >= 8 && new Set(group.map(point => dayKey(point.at, timeZone))).size >= 3
    const values = group.map(point => point.ratio).sort((a, b) => a - b)
    const factor = clamp(values[Math.floor((values.length - 1) * .5)], .45, 1.2)
    const weight = Math.min(calibrated ? .9 : .08, group.length / 30)
    return [{ irradiance, factor: 1 + (factor - 1) * weight, calibrated }]
  })
}

export function estimateLiveSolar(config: Config, hours: WeatherHour[], rows: Row[], now: number,
  dawn: number | null, modeledKW: number): LiveSolarEstimate {
  const result: LiveSolarEstimate = { estimatedKW: modeledKW, estimateSource: 'forecast' }
  const last = rows.at(-1)
  if (!last || !last.idle || last.tankC === null || now - last.at > 180_000) return result
  let first = rows.length - 1
  const oldest = dawn ?? now - 12 * hourMs
  while (first > 0) {
    const previous = rows[first - 1]
    if (!previous.idle || previous.tankC === null || previous.at < oldest || rows[first].at - previous.at > 180_000) break
    first -= 1
  }
  // Keep the period after the tank has had time to settle following other heating.
  const settledAt = rows[first].at + (first > 0 && !rows[first - 1].idle ? hourMs / 2 : 0)
  const settled = rows.slice(first).filter(row => row.at >= settledAt)
  const capacity = config.tank.capacityL * WATER_KWH_PER_L_K
  const start = settled[0]
  if (start && start.tankC !== null && last.at - start.at >= hourMs && last.tankC - start.tankC >= 1) {
    result.dayStoredHeat = { from: start.at, until: last.at, kWh: (last.tankC - start.tankC) * capacity }
  }
  const recent = settled.filter(row => row.at >= now - 70 * 60_000)
  const recentStart = recent[0]
  const irradiance = weatherAt(hours, now).tiltedWm2
  if (!recentStart || recent.length < 36 || last.at - recentStart.at < 40 * 60_000 || irradiance < 35 ||
    last.tankC >= config.tank.maxC - 5) return result
  let peak = -Infinity
  let sumTime = 0, sumTemp = 0, sumTimeTemp = 0, sumTimeSquared = 0, sumModeled = 0
  for (const row of recent) {
    const temperature = row.tankC!
    // A sustained drop means consumption or mixing may dominate the signal.
    if (temperature < peak - 1) return result
    peak = Math.max(peak, temperature)
    const time = (row.at - recentStart.at) / hourMs
    sumTime += time
    sumTemp += temperature
    sumTimeTemp += time * temperature
    sumTimeSquared += time * time
    sumModeled += solarThermal(config.solar, { upperC: temperature, lowerC: temperature }, weatherAt(hours, row.at)).powerKW
  }
  const count = recent.length
  const slope = (count * sumTimeTemp - sumTime * sumTemp) / (count * sumTimeSquared - sumTime ** 2)
  if (!Number.isFinite(slope) || slope < -.5) return result
  const lossKW = (sumTemp / count - config.tank.roomC) * config.tank.insulationWK / 1000
  const observedKW = Math.max(0, slope * capacity + lossKW)
  const extrapolatedKW = clamp(observedKW + modeledKW - sumModeled / count, 0, config.solar.areaM2 * irradiance / 1000)
  const weight = last.tankC - recentStart.tankC! < 1 ? .45 : .65
  return { ...result, estimatedKW: modeledKW * (1 - weight) + extrapolatedKW * weight, estimateSource: 'tank-assisted',
    recentMinutes: Math.round((last.at - recentStart.at) / 60_000) }
}

export async function readLiveSolar(config: Config, hours: WeatherHour[], directory: string, now: number,
  dawn: number | null, modeledKW: number) {
  const rows: Row[] = []
  for (const date of new Set([DateAt(dawn ?? now - hourMs), DateAt(now)])) {
    try {
      const log = await readFile(join(directory, 'telemetry', date + '.jsonl'), 'utf8')
      for (const line of log.split('\n')) {
        const row = parseRow(line)
        if (row && row.at <= now) rows.push(row)
      }
    } catch { /* Missing telemetry leaves the forecast estimate available. */ }
  }
  return estimateLiveSolar(config, hours, rows, now, dawn, modeledKW)
}

export function createBoxSolarLearning(directory: string) {
  const file = join(directory, 'solar-learning.json')
  const telemetry = join(directory, 'telemetry')
  let state: Learned | undefined
  let nextUpdate = 0

  return async (config: Config, hours: WeatherHour[], now: number) => {
    if (!config.solar.enabled || config.solar.areaM2 <= 0) return { points: 0, samplesToday: 0, response: [] }
    const geometry = JSON.stringify([config.location, config.tank, { ...config.solar, calibration: undefined, observedResponse: undefined }])
    if (state?.geometry !== geometry) {
      try { state = JSON.parse(await readFile(file, 'utf8')) } catch { state = undefined }
      if (state?.geometry !== geometry) state = { geometry, points: [] }
      nextUpdate = 0
    }

    if (now >= nextUpdate && hours.length) {
      nextUpdate = now + halfHourlyMinutes * 60_000
      const after = Math.max(hours[0].at, now - 2 * dayMs)
      const before = now - hourMs - 35 * 60_000
      const known = new Set(state.points.map(point => point.at))
      const candidates = hours.filter(({ at }) => at >= after && at <= before && !known.has(at))
      if (candidates.length) {
        try {
          const names = (await readdir(telemetry)).filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) &&
            name.slice(0, 10) >= DateAt(after - hourMs / 2) && name.slice(0, 10) <= DateAt(before + hourMs))
          const groups = new Map<number, Row[]>()
          for (const name of names) {
            const text = await readFile(join(telemetry, name), 'utf8')
            for (const line of text.split('\n')) {
              const sample = parseRow(line)
              if (!sample || sample.at < after - hourMs / 2 || sample.at > before + hourMs) continue
              const key = Math.floor(sample.at / hourMs) * hourMs
              const rows = groups.get(key) ?? []
              rows.push(sample)
              groups.set(key, rows)
            }
          }
          for (const rows of groups.values()) rows.sort((a, b) => a.at - b.at)
          const eligible = candidates.filter(hour => {
            const previous = groups.get(hour.at - hourMs)?.filter(row => row.at >= hour.at - hourMs / 2)
            // Let temperatures settle after auxiliary heating before using the sensor for solar learning.
            return (groups.get(hour.at)?.length ?? 0) >= 45 && previous && previous.length >= 24 &&
              previous.every((row, index) => row.idle && row.tankC !== null &&
                (!index || (row.at > previous[index - 1].at && row.at - previous[index - 1].at <= 180_000)))
          })
          if (eligible.length) {
            const radiation = await satellite(config, eligible[0].at, eligible.at(-1)!.at + hourMs)
            const points = eligible.flatMap(hour => {
              const tiltedWm2 = radiation.get(hour.at)
              if (tiltedWm2 === undefined || tiltedWm2 < minimumLight) return []
              const observation = solarObservation(config, hour.at, groups.get(hour.at)!, { ...hour, tiltedWm2 })
              return observation ? [observation] : []
            })
            if (points.length) {
              const learned = { geometry, points: [...state.points, ...points].sort((a, b) => a.at - b.at).slice(-600) }
              await writeFile(`${file}.new`, JSON.stringify(learned), { mode: 0o600, flush: true })
              await rename(`${file}.new`, file)
              state = learned
            }
          }
        } catch { /* Continue using the prior calibration when the archive or local log is unavailable. */ }
      }
    }
    const recent = state.points.filter(point => point.at <= now && now - point.at <= 30 * dayMs)
    const today = dayKey(now, config.location.timeZone)
    return { points: recent.length, samplesToday: recent.filter(point => dayKey(point.at, config.location.timeZone) === today).length,
      response: solarResponse(recent, config.location.timeZone), lastObservation: recent.at(-1) }
  }
}

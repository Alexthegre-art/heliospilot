import type { WeatherForecast, WeatherHour, WeatherRequest } from '../core/types'
import { clamp, diffuseAndGroundWm2, hourlyGeometry, HOUR_MS, localDate, localMidnight, nextDate, solarEvents, solarPosition } from './solar'

export const DEFAULT_WEATHER_WEIGHTS: Record<string, number> = Object.freeze({
  ecmwf_ifs025: 0.4,
  gfs_seamless: 0.25,
  icon_seamless: 0.35,
})

export const WEATHER_MODEL_NAMES: Record<string, string> = Object.freeze({
  ecmwf_ifs025: 'ECMWF IFS 0.25°',
  gfs_seamless: 'NOAA GFS',
  icon_seamless: 'DWD ICON',
  best_match: 'Open-Meteo Best Match',
})

const variables = {
  temperatureC: 'temperature_2m',
  cloudCoverPct: 'cloud_cover',
  directWm2: 'direct_radiation',
  diffuseWm2: 'diffuse_radiation',
  shortwaveWm2: 'shortwave_radiation',
  tiltedWm2: 'global_tilted_irradiance',
  windKmh: 'wind_speed_10m',
  humidityPct: 'relative_humidity_2m',
} as const

type Field = keyof typeof variables
type Reading = Partial<Record<Field, number>>
type Columns = Record<string, unknown>
const fields = Object.keys(variables) as Field[]
const solarFields: Field[] = ['directWm2', 'diffuseWm2', 'shortwaveWm2', 'tiltedWm2']
export const OPEN_METEO_VARIABLES = [...Object.values(variables), 'direct_normal_irradiance']

export function asRecord(value: unknown): Columns {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Columns : {}
}

export function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function epochMs(value: unknown): number | undefined {
  const seconds = finiteNumber(value)
  return seconds !== undefined && Number.isSafeInteger(seconds) && seconds >= 0 && seconds < 4133980800
    ? seconds * 1000 : undefined
}

function readModelColumn(columns: Columns, name: string, model: string, onlyModel: boolean): unknown {
  return columns[`${name}_${model}`] ?? (onlyModel ? columns[name] : undefined)
}

function arrayValue(column: unknown, index: number): unknown {
  return Array.isArray(column) ? column[index] : undefined
}

function radiation(value: number, unit: unknown): number | undefined {
  if (unit === 'kW/m²' || unit === 'kW/m2') value *= 1000
  else if (unit !== undefined && unit !== 'W/m²' && unit !== 'W/m2') return undefined
  return clamp(value, 0, 1700)
}

function normalize(field: Field, value: unknown, unit: unknown): number | undefined {
  const number = finiteNumber(value)
  if (number === undefined) return undefined
  if (field === 'temperatureC') {
    const celsius = unit === '°F' ? (number - 32) * 5 / 9 : number
    return (unit === undefined || unit === '°F' || unit === '°C') && celsius >= -90 && celsius <= 65
      ? celsius : undefined
  }
  if (field === 'windKmh') {
    const factors: Record<string, number> = { 'km/h': 1, 'm/s': 3.6, mph: 1.609344, kn: 1.852 }
    const factor = unit === undefined ? 1 : factors[String(unit)]
    return factor === undefined ? undefined : clamp(number * factor, 0, 500)
  }
  if (field === 'humidityPct' || field === 'cloudCoverPct') {
    return unit === undefined || unit === '%' ? clamp(number, 0, 100) : undefined
  }
  return radiation(number, unit)
}

function deriveRadiation(reading: Reading, directNormal: number | undefined,
  geometry: ReturnType<typeof hourlyGeometry>, tiltDeg: number, night: boolean, derived: Set<Field>) {
  const set = (field: Field, value: number) => {
    if (reading[field] !== undefined) return
    reading[field] = clamp(value, 0, 1700)
    derived.add(field)
  }
  if (night) {
    solarFields.forEach((field) => { reading[field] = 0 })
    return
  }
  if (directNormal !== undefined) set('directWm2', directNormal * geometry.cosZenith)
  if (reading.directWm2 !== undefined && reading.diffuseWm2 !== undefined) {
    set('shortwaveWm2', reading.directWm2 + reading.diffuseWm2)
  }
  const horizontal = reading.shortwaveWm2
  if (horizontal === undefined) return
  if (reading.directWm2 !== undefined) set('diffuseWm2', horizontal - reading.directWm2)
  if (reading.diffuseWm2 === undefined) {
    // Erbs hourly diffuse fraction from clearness index when only global radiation is available.
    const kt = clamp(horizontal / Math.max(1, geometry.extraterrestrial), 0, 1)
    const fraction = kt <= 0.22 ? 1 - 0.09 * kt : kt <= 0.8
      ? 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4
      : 0.165
    set('diffuseWm2', horizontal * fraction)
  }
  const diffuse = reading.diffuseWm2 ?? 0
  set('directWm2', horizontal - diffuse)
  const direct = reading.directWm2 ?? 0
  const beamNormal = directNormal ?? clamp(direct / Math.max(0.06, geometry.cosZenith), 0, 1300)
  set('tiltedWm2', beamNormal * geometry.cosIncidence + diffuseAndGroundWm2(diffuse, horizontal, tiltDeg))
}

function weightFor(model: string, weights: WeatherRequest['weights'], onlyModel: boolean): number {
  if (onlyModel && model === 'best_match') return 1
  const value = weights?.[model] ?? DEFAULT_WEATHER_WEIGHTS[model] ?? 0
  return Number.isFinite(value) && value > 0 ? Math.min(value, 1000) : 0
}

interface WeightedReading { value: number; weight: number }

function summarize(readings: WeightedReading[]) {
  let totalWeight = 0
  let total = 0
  let min = Infinity
  let max = -Infinity
  for (const { value, weight } of readings) {
    totalWeight += weight
    total += value * weight
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  if (totalWeight === 0) return { mean: undefined, deviation: 0, range: 0, count: 0 }
  const mean = total / totalWeight
  const variance = readings.reduce((sum, { value, weight }) => sum + weight * (value - mean) ** 2, 0) / totalWeight
  return { mean, deviation: Math.sqrt(variance), range: max - min, count: readings.length }
}

export class ForecastValidationError extends Error {}

interface AggregateRow {
  at: number
  readings: Reading
  temperature: ReturnType<typeof summarize>
  tilted: ReturnType<typeof summarize>
}

function adjacentEstimate(rows: AggregateRow[], index: number, field: Field): number | undefined {
  for (const distance of [1, 2]) {
    const before = rows[index - distance]?.readings[field]
    const after = rows[index + distance]?.readings[field]
    if (before !== undefined && after !== undefined) return (before + after) / 2
  }
  return undefined
}

function daylightScenario(hour: WeatherHour, factor: number, temperatureDelta: number): WeatherHour {
  return {
    ...hour, temperatureC: hour.temperatureC + temperatureDelta,
    directWm2: clamp(hour.directWm2 * factor, 0, 1700),
    diffuseWm2: clamp(hour.diffuseWm2 * factor, 0, 1700),
    shortwaveWm2: clamp(hour.shortwaveWm2 * factor, 0, 1700),
    tiltedWm2: clamp(hour.tiltedWm2 * factor, 0, 1700),
  }
}

export function parseOpenMeteo(input: unknown, modelIds: string[], request: WeatherRequest,
  updatedAt: number, now = updatedAt): WeatherForecast {
  const data = asRecord(input)
  const hourly = asRecord(data.hourly)
  const daily = asRecord(data.daily)
  const units = asRecord(data.hourly_units)
  if (!Array.isArray(hourly.time) || hourly.time.length < 24 || hourly.time.length > 288) {
    throw new ForecastValidationError('Forecast has no usable hourly grid')
  }
  const timestamps = hourly.time.map(epochMs)
  const firstAt = timestamps[0]
  if (firstAt === undefined || timestamps.some((at, index) => at !== firstAt + index * HOUR_MS)) {
    throw new ForecastValidationError('Forecast has an invalid hourly grid')
  }
  // Open-Meteo starts days at the request's fixed UTC offset. Around a spring
  // change, that first timestamp can still be on the previous local date.
  const offsetSeconds = finiteNumber(data.utc_offset_seconds)
  const firstDate = offsetSeconds !== undefined && Math.abs(offsetSeconds) <= 14 * 3600
    ? new Date(firstAt + offsetSeconds * 1000).toISOString().slice(0, 10)
    : localDate(firstAt, request.timeZone)
  const today = localDate(now, request.timeZone)
  const lastDate = nextDate(today, 8)
  const lastAt = localMidnight(lastDate, request.timeZone)
  const onlyModel = modelIds.length === 1
  let eligibleModels = modelIds.map((id) => ({ id, weight: weightFor(id, request.weights, onlyModel) }))
    .filter(({ weight }) => weight > 0)
  // An all-zero weight selection uses the published defaults.
  if (!eligibleModels.length) {
    eligibleModels = modelIds.map((id) => ({ id, weight: DEFAULT_WEATHER_WEIGHTS[id] ?? 1 }))
  }
  const estimated = new Set<Field>()
  const usedModels = new Set<string>()
  const rows: AggregateRow[] = []
  for (let index = 0; index < timestamps.length - 1; index++) {
    const at = firstAt + index * HOUR_MS
    if (at >= lastAt) break
    const geometry = hourlyGeometry(at, request)
    const night = geometry.daylightHoursFraction === 0
      && solarPosition(at, request).cosZenith <= 0 && solarPosition(at + HOUR_MS, request).cosZenith <= 0
    const models = eligibleModels.map(({ id, weight }) => {
      const read = (field: string, sampleIndex: number) =>
        arrayValue(readModelColumn(hourly, field, id, onlyModel), sampleIndex)
      const unit = (field: string) => readModelColumn(units, field, id, onlyModel)
      const readings: Reading = {}
      for (const field of fields) {
        // Solar samples are averages for the hour ENDING at the API's timestamp.
        const i = solarFields.includes(field) ? index + 1 : index
        const key = variables[field]
        const value = normalize(field, read(key, i), unit(key))
        if (value !== undefined) readings[field] = value
      }
      if (Object.keys(readings).length === 0) return { weight, readings }
      usedModels.add(id)
      const dni = 'direct_normal_irradiance'
      const directNormal = finiteNumber(read(dni, index + 1))
      deriveRadiation(readings, directNormal === undefined ? undefined : radiation(directNormal, unit(dni)),
        geometry, request.tiltDeg, night, estimated)
      return { weight, readings }
    })
    const readingFor = (field: Field) => summarize(models.flatMap(({ weight, readings }) => {
      const value = readings[field]
      return value === undefined ? [] : [{ value, weight }]
    }))
    const temperature = readingFor('temperatureC')
    const tilted = readingFor('tiltedWm2')
    const readings: Reading = {}
    for (const field of fields) {
      const value = field === 'temperatureC' ? temperature.mean : field === 'tiltedWm2' ? tilted.mean : readingFor(field).mean
      if (value !== undefined) readings[field] = value
    }
    rows.push({ at, readings, temperature, tilted })
  }

  const defaults = { cloudCoverPct: 50, windKmh: 0, humidityPct: 70, directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0 }
  let rowsWithHours = rows.map((row, index) => {
    const get = (field: Field, fallback?: number) => {
      if (row.readings[field] !== undefined) return row.readings[field]
      const substitute = adjacentEstimate(rows, index, field) ?? fallback
      if (substitute !== undefined) estimated.add(field)
      return substitute
    }
    const temperatureC = get('temperatureC')
    const tiltedWm2 = get('tiltedWm2')
    if (temperatureC === undefined || tiltedWm2 === undefined) return null
    return {
      row,
      hour: {
        at: row.at, temperatureC, tiltedWm2,
        cloudCoverPct: get('cloudCoverPct', defaults.cloudCoverPct) ?? defaults.cloudCoverPct,
        windKmh: get('windKmh', defaults.windKmh) ?? defaults.windKmh,
        humidityPct: get('humidityPct', defaults.humidityPct) ?? defaults.humidityPct,
        directWm2: get('directWm2', defaults.directWm2) ?? defaults.directWm2,
        diffuseWm2: get('diffuseWm2', defaults.diffuseWm2) ?? defaults.diffuseWm2,
        shortwaveWm2: get('shortwaveWm2', defaults.shortwaveWm2) ?? defaults.shortwaveWm2,
      },
    }
  })

  const currentIndex = Math.floor((now - firstAt) / HOUR_MS)
  if (!rowsWithHours[currentIndex]) throw new ForecastValidationError('Forecast does not cover the current hour')
  let startIndex = currentIndex
  let endIndex = currentIndex + 1
  while (startIndex > 0 && rowsWithHours[startIndex - 1]) startIndex--
  while (endIndex < rowsWithHours.length && rowsWithHours[endIndex]) endIndex++
  rowsWithHours = rowsWithHours.slice(startIndex, endIndex)
  if (endIndex - currentIndex < 49) throw new ForecastValidationError('Forecast covers less than two days')
  const available = rowsWithHours.flatMap((row) => row ? [row] : [])
  const near = available.filter(({ hour }) => hour.at >= now - HOUR_MS && hour.at < now + 24 * HOUR_MS)
  const temperatureComparisons = near.filter(({ row }) => row.temperature.count > 1)
  const daylight = near.filter(({ hour }) => hour.tiltedWm2 >= 40)
  const solarComparisons = daylight.filter(({ row }) => row.tilted.count > 1)
  const disagreement = {
    temperatureC: temperatureComparisons.reduce((total, { row }) => total + row.temperature.range, 0) / Math.max(1, temperatureComparisons.length),
    tiltedWm2: solarComparisons.reduce((total, { row }) => total + row.tilted.range, 0) / Math.max(1, solarComparisons.length),
  }
  const enoughComparison = temperatureComparisons.length >= 16 && solarComparisons.length >= Math.ceil(daylight.length * 0.65)
  const confidence = !enoughComparison || disagreement.temperatureC > 5 || disagreement.tiltedWm2 > 200 ? 'low'
    : estimated.size || disagreement.temperatureC > 2.5 || disagreement.tiltedWm2 > 90 ? 'medium' : 'high'
  const scenarios = available.map(({ hour, row }) => {
    const degrees = row.temperature.count > 1 ? clamp(row.temperature.deviation * 1.5, 0.5, 7) : 2.5
    const solarRatio = row.tilted.count > 1 ? clamp(row.tilted.deviation * 1.5 / Math.max(80, hour.tiltedWm2), 0.1, 0.75) : 0.3
    return { conservative: daylightScenario(hour, 1 - solarRatio, -degrees), optimistic: daylightScenario(hour, 1 + solarRatio, degrees) }
  })
  const days = Array.from({ length: 10 }, (_, index) => {
    const date = nextDate(firstDate, index)
    const at = localMidnight(date, request.timeZone)
    if (date < today || date >= lastDate || at >= firstAt + endIndex * HOUR_MS) return null
    const getEvent = (field: 'sunrise' | 'sunset') => {
      for (const model of eligibleModels) {
        const event = epochMs(arrayValue(readModelColumn(daily, field, model.id, onlyModel), index))
        if (event !== undefined && localDate(event, request.timeZone) === date) return event
      }
      return null
    }
    const sunrise = getEvent('sunrise')
    const sunset = getEvent('sunset')
    if (sunrise !== null && sunset !== null) return { date, sunrise, sunset }
    const calculated = solarEvents(at, localMidnight(nextDate(date), request.timeZone), request)
    return { date, sunrise: sunrise ?? calculated.sunrise, sunset: sunset ?? calculated.sunset }
  }).flatMap((day) => day ? [day] : [])
  const eventsToday = days.find((day) => day.date === today)
  return {
    hours: available.map(({ hour }) => hour),
    conservative: scenarios.map((scenario) => scenario.conservative),
    optimistic: scenarios.map((scenario) => scenario.optimistic),
    timeZone: request.timeZone, updatedAt, source: 'live', confidence, models: [...usedModels], days,
    sunrise: eventsToday?.sunrise ?? null, sunset: eventsToday?.sunset ?? null,
    ...(enoughComparison && { disagreement }),
    ...(estimated.size > 0 && { estimatedFields: [...estimated] }),
  }
}

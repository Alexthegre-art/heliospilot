import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WeatherRequest } from '../core/types'
import type { CachedForecastPayload, WeatherCache } from './cache'
import { DEFAULT_WEATHER_WEIGHTS, getDemoForecast, OpenMeteoWeatherProvider, searchLocations } from './index'
import { parseOpenMeteo } from './forecast'
import { HOUR_MS, localDate } from './solar'

const start = Date.UTC(2026, 5, 21)
const now = start + 11 * HOUR_MS
const request: WeatherRequest = { latitude: 0, longitude: 0, timeZone: 'UTC', tiltDeg: 40, azimuthDeg: 180 }
const models = Object.keys(DEFAULT_WEATHER_WEIGHTS)

function payloadFor(ids = models, previousDays = 0) {
  const first = start - previousDays * 24 * HOUR_MS
  const indices = Array.from({ length: (9 + previousDays) * 24 }, (_, index) => index)
  const hourly: Record<string, Array<number | null>> = {
    time: indices.map((index) => (first + index * HOUR_MS) / 1000),
  }
  const hourlyUnits: Record<string, string> = {}
  const daily: Record<string, number[]> = { time: indices.slice(0, 9 + previousDays).map((index) => first / 1000 + index * 86400) }
  ids.forEach((id, modelIndex) => {
    const column = (key: string) => ids.length > 1 ? `${key}_${id}` : key
    const radiation = (index: number) => index % 24 >= 7 && index % 24 <= 18 ? 360 + index % 24 + modelIndex * 12 : 0
    hourly[column('temperature_2m')] = indices.map(() => [10, 14, 30][modelIndex] ?? 10)
    hourly[column('cloud_cover')] = indices.map(() => 20)
    hourly[column('global_tilted_irradiance')] = indices.map(radiation)
    hourly[column('shortwave_radiation')] = indices.map((index) => radiation(index) * 0.9)
    hourly[column('direct_radiation')] = indices.map((index) => radiation(index) * 0.6)
    hourly[column('diffuse_radiation')] = indices.map((index) => radiation(index) * 0.3)
    hourly[column('wind_speed_10m')] = indices.map(() => 12)
    hourly[column('relative_humidity_2m')] = indices.map(() => 66)
    hourlyUnits[column('temperature_2m')] = '°C'
    hourlyUnits[column('wind_speed_10m')] = 'km/h'
    daily[column('sunrise')] = daily.time.map((midnight) => midnight + 21600)
    daily[column('sunset')] = daily.time.map((midnight) => midnight + 64800)
  })
  return { hourly, hourly_units: hourlyUnits, daily }
}

function memoryCache(seed?: CachedForecastPayload): WeatherCache {
  let latest = seed
  return {
    async get() { return latest },
    async put(_key, payload) { latest = payload },
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('Open-Meteo response normalization', () => {
  it('renormalizes weights per variable, converts units, and aligns hourly radiation to interval start', () => {
    const payload = payloadFor()
    payload.hourly.temperature_2m_icon_seamless.fill(null)
    payload.hourly.temperature_2m_gfs_seamless.fill(50)
    payload.hourly_units.temperature_2m_gfs_seamless = '°F'
    payload.hourly.wind_speed_10m_ecmwf_ifs025.fill(10)
    payload.hourly_units.wind_speed_10m_ecmwf_ifs025 = 'm/s'
    const forecast = parseOpenMeteo(payload, models, request, now)
    const hour = forecast.hours.find(({ at }) => at === now)
    expect(hour?.temperatureC).toBeCloseTo(10)
    expect(hour?.windKmh).toBeCloseTo(36 * 0.4 + 12 * 0.6)
    expect(hour?.tiltedWm2).toBeCloseTo(372 + 12 * 0.25 + 24 * 0.35)
    expect(forecast.hours).toHaveLength(192)
    expect(forecast.sunrise).toBe(start + 6 * HOUR_MS)
    expect(forecast.sunset).toBe(start + 18 * HOUR_MS)
  })

  it('reports disagreement and separates expected, conservative and optimistic conditions', () => {
    const forecast = parseOpenMeteo(payloadFor(), models, request, now)
    expect(forecast.disagreement?.temperatureC).toBe(20)
    expect(forecast.confidence).toBe('low')
    const index = forecast.hours.findIndex(({ at }) => at === now)
    expect(forecast.conservative[index].temperatureC).toBeLessThan(forecast.hours[index].temperatureC)
    expect(forecast.optimistic[index].tiltedWm2).toBeGreaterThan(forecast.hours[index].tiltedWm2)
    expect(forecast.optimistic[2].tiltedWm2).toBe(0)
  })

  it('projects fallback irradiance onto the configured plane and records derived fields', () => {
    const payload = payloadFor(['best_match'])
    delete payload.hourly.global_tilted_irradiance
    delete payload.hourly.relative_humidity_2m
    const east = parseOpenMeteo(payload, ['best_match'], { ...request, azimuthDeg: 90 }, now)
    const west = parseOpenMeteo(payload, ['best_match'], { ...request, azimuthDeg: 270 }, now)
    expect(east.hours[8].tiltedWm2).toBeGreaterThan(west.hours[8].tiltedWm2)
    expect(west.hours[15].tiltedWm2).toBeGreaterThan(east.hours[15].tiltedWm2)
    expect(east.hours[2].tiltedWm2).toBe(0)
    expect(east.hours[10].humidityPct).toBe(70)
    expect(east.estimatedFields).toContain('tiltedWm2')
    expect(east.estimatedFields).toContain('humidityPct')
  })

  it('rejects invalid grids or insufficient temperature coverage', () => {
    const payload = payloadFor()
    payload.hourly.time[8] = payload.hourly.time[7]
    expect(() => parseOpenMeteo(payload, models, request, now)).toThrow('hourly grid')
    const missing = payloadFor()
    models.forEach((id) => missing.hourly[`temperature_2m_${id}`].fill(null))
    expect(() => parseOpenMeteo(missing, models, request, now)).toThrow('current hour')
  })

  it('keeps the full local outlook when the fixed API offset crosses the spring transition', () => {
    const springDay = Date.parse('2026-03-29')
    const offsetSeconds = 3 * 3600
    const shiftSeconds = (springDay - start) / 1000 - offsetSeconds
    const payload = payloadFor()
    payload.hourly.time = payload.hourly.time.map((at) => at === null ? at : at + shiftSeconds)
    for (const key of Object.keys(payload.daily)) {
      payload.daily[key] = payload.daily[key].map((at) => at + shiftSeconds)
    }
    const timeZone = 'Europe/Athens'
    const forecast = parseOpenMeteo({ ...payload, utc_offset_seconds: offsetSeconds }, models,
      { ...request, latitude: 38, longitude: 24, timeZone }, springDay + 11 * HOUR_MS)
    expect(forecast.days[0]?.date).toBe('2026-03-29')
    expect(forecast.days[7]?.date).toBe('2026-04-05')
    expect(forecast.hours.filter(({ at }) => localDate(at, timeZone) === '2026-03-29')).toHaveLength(23)
  })
})

describe('Weather fallbacks and request policy', () => {
  it('lets the box match past observations to weather while preserving the full future outlook', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payloadFor(models, 2)))
    const provider = new OpenMeteoWeatherProvider({ pastDays: 2, fetcher, cache: memoryCache(), time: () => now })
    const forecast = await provider.getForecast(request)
    expect(String(fetcher.mock.calls[0][0])).toContain('past_days=2')
    expect(forecast.hours[0].at).toBe(start - 48 * HOUR_MS)
    expect(forecast.hours.at(-1)?.at).toBe(start + 191 * HOUR_MS)
    expect(forecast.days).toHaveLength(8)
    expect(forecast.days[0].date).toBe('2026-06-21')
  })
  it('sends collector geometry and reweights cached model data without refetching', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payloadFor()))
    const provider = new OpenMeteoWeatherProvider({ fetcher, time: () => now, cache: memoryCache() })
    const original = await provider.getForecast({ ...request, azimuthDeg: 90 })
    const changed = await provider.getForecast({
      ...request, azimuthDeg: 90, weights: { ecmwf_ifs025: 0, gfs_seamless: 0, icon_seamless: 1 },
    })
    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.searchParams.get('tilt')).toBe('40')
    expect(url.searchParams.get('azimuth')).toBe('-90')
    expect(url.searchParams.get('timeformat')).toBe('unixtime')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(original.source).toBe('live')
    expect(changed.source).toBe('cached')
    expect(changed.models).toEqual(['icon_seamless'])
    expect(changed.hours[10]?.temperatureC).toBe(30)
  })

  it('tries Best Match when the explicit model bundle is incompatible', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: true }, { status: 400 }))
      .mockResolvedValueOnce(Response.json(payloadFor(['best_match'])))
    const provider = new OpenMeteoWeatherProvider({ fetcher, time: () => now, cache: memoryCache() })
    const forecast = await provider.getForecast(request)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(forecast.source).toBe('live')
    expect(forecast.models).toEqual(['best_match'])
    expect(forecast.confidence).toBe('low')
  })

  it('retains the last good forecast and its timestamp when offline, then falls back to demo as it expires', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const cache = memoryCache({ updatedAt: start, payload: payloadFor(), models })
    let time = now
    const provider = new OpenMeteoWeatherProvider({ fetcher, cache, time: () => time, online: () => false })
    const cached = await provider.getForecast(request, { force: true })
    expect(cached.source).toBe('cached')
    expect(cached.updatedAt).toBe(start)
    expect(cached.confidence).toBe('low')
    time = start + 49 * HOUR_MS
    const demo = await provider.getForecast(request)
    expect(demo.source).toBe('demo')
    expect(demo.updatedAt).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('backs off after HTTP 429 even if a different location is selected', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      status: 429, headers: { 'Retry-After': '300' },
    }))
    const provider = new OpenMeteoWeatherProvider({ fetcher, time: () => now, cache: memoryCache() })
    expect((await provider.getForecast(request, { force: true })).source).toBe('demo')
    await provider.getForecast({ ...request, latitude: 30 }, { force: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('shares in-flight requests and throttles a forced refresh after success', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payloadFor()))
    const provider = new OpenMeteoWeatherProvider({ fetcher, time: () => now, cache: memoryCache() })
    const [first, second] = await Promise.all([provider.getForecast(request), provider.getForecast(request)])
    expect(first.source).toBe('live')
    expect(second.source).toBe('live')
    expect((await provider.getForecast(request, { force: true })).source).toBe('cached')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('finds supported local cities when geocoding is offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const result = await searchLocations('Αθη', 'el')
    expect(result[0]).toMatchObject({ name: 'Αθήνα', timeZone: 'Europe/Athens' })
    await expect(searchLocations('unknown', 'en')).rejects.toThrow('offline')
  })
})

describe('Deterministic demonstration weather', () => {
  const athens = { latitude: 37.9838, longitude: 23.7275, timeZone: 'Europe/Athens', tiltDeg: 45, azimuthDeg: 180 }

  it('has zero fully nocturnal solar irradiance and honors collector geometry', () => {
    const demo = getDemoForecast(athens, now)
    const north = getDemoForecast({ ...athens, azimuthDeg: 0 }, now)
    expect(demo).toEqual(getDemoForecast(athens, now))
    expect(demo.hours[2].tiltedWm2).toBe(0)
    expect(demo.hours[13].tiltedWm2).toBeGreaterThan(north.hours[13].tiltedWm2)
    expect(demo.updatedAt).toBeNull()
  })

  it.each([['2026-03-29', 23], ['2026-10-25', 25]])('preserves elapsed-hour steps through DST on %s', (date, count) => {
    const demo = getDemoForecast(athens, Date.parse(`${date}T12:00Z`))
    expect(demo.days[0]?.date).toBe(date)
    expect(demo.hours.filter((hour) => localDate(hour.at, athens.timeZone) === date)).toHaveLength(count)
    expect(demo.hours.every((hour, index) => index === 0 || hour.at - demo.hours[index - 1].at === HOUR_MS)).toBe(true)
  })
})

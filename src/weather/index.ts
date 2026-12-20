import type { Config, WeatherForecast, WeatherProvider, WeatherRequest } from '../core/types'
import { IndexedDbWeatherCache, type CachedForecastPayload, type WeatherCache } from './cache'
import { getDemoForecast } from './demo'
import { DEFAULT_WEATHER_WEIGHTS, ForecastValidationError, OPEN_METEO_VARIABLES, parseOpenMeteo } from './forecast'
import { fetchJson, WeatherHttpError, withAbort } from './http'
import { clamp, HOUR_MS, validTimeZone } from './solar'

export { getDemoForecast } from './demo'
export { DEFAULT_WEATHER_WEIGHTS, WEATHER_MODEL_NAMES } from './forecast'
export { searchLocations, type LocationSuggestion } from './locations'

export const OPEN_METEO_URL = 'https://open-meteo.com/'
export const OPEN_METEO_LICENCE_URL = 'https://open-meteo.com/en/licence'
export const OPEN_METEO_TERMS_URL = 'https://open-meteo.com/en/terms'

const REFRESH_MS = 30 * 60 * 1000
const SUCCESS_THROTTLE_MS = 5 * 60 * 1000
const ERROR_THROTTLE_MS = 60 * 1000
const MAX_STALE_MS = 48 * HOUR_MS
const MODELS = Object.keys(DEFAULT_WEATHER_WEIGHTS)

export function defaultWeatherRequest(config: Config): WeatherRequest {
  return {
    latitude: config.location.latitude, longitude: config.location.longitude, timeZone: config.location.timeZone,
    tiltDeg: config.solar.tiltDeg, azimuthDeg: config.solar.azimuthDeg, weights: config.weatherWeights,
  }
}

function normalizedRequest(request: WeatherRequest): WeatherRequest | null {
  if (!Number.isFinite(request.latitude) || Math.abs(request.latitude) > 90
    || !Number.isFinite(request.longitude) || Math.abs(request.longitude) > 180
    || !Number.isFinite(request.tiltDeg) || !Number.isFinite(request.azimuthDeg) || !validTimeZone(request.timeZone)) {
    return null
  }
  return {
    ...request, latitude: Number(request.latitude.toFixed(5)), longitude: Number(request.longitude.toFixed(5)),
    tiltDeg: Number(clamp(request.tiltDeg, 0, 90).toFixed(2)),
    azimuthDeg: Number(((request.azimuthDeg % 360 + 360) % 360).toFixed(2)),
  }
}

function forecastURL(request: WeatherRequest, models: string[], pastDays: number) {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(request.latitude), longitude: String(request.longitude), timezone: request.timeZone,
    tilt: String(request.tiltDeg), azimuth: String(request.azimuthDeg - 180),
    hourly: OPEN_METEO_VARIABLES.join(','), daily: 'sunrise,sunset', models: models.join(','),
    temperature_unit: 'celsius', wind_speed_unit: 'kmh', timeformat: 'unixtime', forecast_days: '9',
  }).toString()
  if (pastDays > 0) url.searchParams.set('past_days', String(pastDays))
  return url
}

interface ForecastOptions { force?: boolean; signal?: AbortSignal }

interface ProviderOptions {
  refreshMs?: number
  pastDays?: 0 | 2
  fetcher?: typeof fetch
  time?: () => number
  online?: () => boolean
  cache?: WeatherCache
}

export class OpenMeteoWeatherProvider implements WeatherProvider {
  readonly #fetcher: typeof fetch
  readonly #time: () => number
  readonly #online: () => boolean
  readonly #cache: WeatherCache
  readonly #refreshMs: number
  readonly #pastDays: number
  #pending = new Map<string, Promise<CachedForecastPayload | null>>()
  #nextAttempt = new Map<string, number>()
  #globalBackoffUntil = 0

  constructor(options: ProviderOptions = {}) {
    this.#fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
    this.#time = options.time ?? Date.now
    this.#online = options.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
    this.#cache = options.cache ?? new IndexedDbWeatherCache()
    this.#refreshMs = options.refreshMs ?? REFRESH_MS
    this.#pastDays = options.pastDays ?? 0
  }

  async getForecast(request: WeatherRequest, options: ForecastOptions = {}): Promise<WeatherForecast> {
    options.signal?.throwIfAborted()
    const normalized = normalizedRequest(request)
    const now = this.#time()
    if (!normalized) return getDemoForecast(request, now)
    const key = JSON.stringify([normalized.latitude, normalized.longitude, normalized.timeZone,
      normalized.tiltDeg, normalized.azimuthDeg])
    const cachedPayload = await withAbort(this.#cache.get(key).catch(() => undefined), options.signal)
    const cached = this.#fromCache(cachedPayload, normalized, now)
    const cacheAge = now - (cached?.updatedAt ?? 0)
    const mayUseCache = cached && !options.force && cacheAge < this.#refreshMs
    if (mayUseCache || !this.#online() || now < this.#globalBackoffUntil) {
      return cached ?? getDemoForecast(normalized, now)
    }
    let active = this.#pending.get(key)
    if (!active && now >= (this.#nextAttempt.get(key) ?? 0)) {
      active = this.#refresh(key, normalized)
      this.#pending.set(key, active)
    }
    if (active) {
      const payload = await withAbort(active, options.signal)
      if (payload) {
        try {
          return parseOpenMeteo(payload.payload, payload.models, normalized, payload.updatedAt, this.#time())
        } catch {
          // A concurrent request can share the raw data while using a different weight configuration.
        }
      }
    }
    return cached ?? getDemoForecast(normalized, now)
  }

  #fromCache(payload: CachedForecastPayload | undefined, request: WeatherRequest, now: number): WeatherForecast | undefined {
    if (!payload || !Number.isFinite(payload.updatedAt) || !Array.isArray(payload.models)) return undefined
    const age = now - payload.updatedAt
    if (age < -SUCCESS_THROTTLE_MS || age > MAX_STALE_MS) return undefined
    try {
      const forecast = parseOpenMeteo(payload.payload, payload.models, request, payload.updatedAt, now)
      return { ...forecast, source: 'cached', confidence: age > 6 * HOUR_MS ? 'low' : forecast.confidence }
    } catch {
      return undefined
    }
  }

  async #fetchModels(request: WeatherRequest, models: string[]) {
    const payload = await fetchJson(forecastURL(request, models, this.#pastDays), this.#fetcher)
    const updatedAt = this.#time()
    parseOpenMeteo(payload, models, request, updatedAt)
    return { payload, models, updatedAt }
  }

  async #refresh(key: string, request: WeatherRequest): Promise<CachedForecastPayload | null> {
    let delay = ERROR_THROTTLE_MS
    try {
      let payload: CachedForecastPayload
      try {
        payload = await this.#fetchModels(request, MODELS)
      } catch (error) {
        const incompatible = error instanceof ForecastValidationError
          || (error instanceof WeatherHttpError && (error.status === 400 || error.status === 422))
        if (!incompatible) throw error
        payload = await this.#fetchModels(request, ['best_match'])
      }
      delay = SUCCESS_THROTTLE_MS
      await this.#cache.put(key, payload).catch(() => undefined)
      return payload
    } catch (error) {
      if (error instanceof WeatherHttpError && error.status === 429) {
        const seconds = Number(error.retryAfter)
        const dateDelay = error.retryAfter ? Date.parse(error.retryAfter) - this.#time() : 0
        const retryAfter = Number.isFinite(seconds) ? seconds * 1000 : dateDelay
        delay = Number.isFinite(retryAfter) ? clamp(retryAfter, ERROR_THROTTLE_MS, 24 * HOUR_MS) : ERROR_THROTTLE_MS
        this.#globalBackoffUntil = this.#time() + delay
      }
      return null
    } finally {
      this.#pending.delete(key)
      const now = this.#time()
      for (const [requestKey, retryAt] of this.#nextAttempt) {
        if (retryAt <= now) this.#nextAttempt.delete(requestKey)
      }
      this.#nextAttempt.set(key, now + delay)
    }
  }
}

const provider: WeatherProvider = new OpenMeteoWeatherProvider()

export function getForecast(request: WeatherRequest, options?: ForecastOptions): Promise<WeatherForecast> {
  return provider.getForecast(request, options)
}

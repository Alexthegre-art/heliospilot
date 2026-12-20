import type { LocationConfig } from '../core/types'
import { asRecord, finiteNumber } from './forecast'
import { fetchJson } from './http'
import { validTimeZone } from './solar'

export interface LocationSuggestion extends LocationConfig {
  country?: string
  adminArea?: string
}

const greekCities = [
  { el: 'Αθήνα', en: 'Athens', latitude: 37.9838, longitude: 23.7275 },
  { el: 'Θεσσαλονίκη', en: 'Thessaloniki', latitude: 40.6401, longitude: 22.9444 },
  { el: 'Πάτρα', en: 'Patras', latitude: 38.2466, longitude: 21.7346 },
  { el: 'Ηράκλειο', en: 'Heraklion', latitude: 35.3387, longitude: 25.1442 },
  { el: 'Λάρισα', en: 'Larissa', latitude: 39.639, longitude: 22.4191 },
  { el: 'Ιωάννινα', en: 'Ioannina', latitude: 39.665, longitude: 20.8537 },
  { el: 'Βόλος', en: 'Volos', latitude: 39.3622, longitude: 22.9422 },
  { el: 'Χανιά', en: 'Chania', latitude: 35.5138, longitude: 24.018 },
]

function fold(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/ς/g, 'σ')
}

function offlineResults(query: string, language: 'el' | 'en'): LocationSuggestion[] {
  const search = fold(query)
  return greekCities.filter((city) => [city.el, city.en].some((name) => fold(name).startsWith(search)))
    .map((city) => ({
      name: city[language], latitude: city.latitude, longitude: city.longitude,
      timeZone: 'Europe/Athens', country: language === 'el' ? 'Ελλάδα' : 'Greece',
    }))
}

function parseLocation(value: unknown): LocationSuggestion | null {
  const result = asRecord(value)
  const { name, timezone, country, admin1 } = result
  const latitude = finiteNumber(result.latitude)
  const longitude = finiteNumber(result.longitude)
  if (typeof name !== 'string' || name.trim().length === 0 || latitude === undefined || longitude === undefined
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
    || typeof timezone !== 'string' || !validTimeZone(timezone)) return null
  return {
    name, latitude, longitude, timeZone: timezone,
    ...(typeof country === 'string' && { country }), ...(typeof admin1 === 'string' && { adminArea: admin1 }),
  }
}

const locationCache = new Map<string, LocationSuggestion[]>()

export async function searchLocations(input: string, language: 'el' | 'en' = 'en', signal?: AbortSignal): Promise<LocationSuggestion[]> {
  signal?.throwIfAborted()
  const query = input.trim().slice(0, 100)
  if (query.length < 2) return []
  const key = `${language}:${query}`
  const cached = locationCache.get(key)
  if (cached) return cached
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
  url.search = new URLSearchParams({ name: query, language, count: '8', format: 'json' }).toString()
  try {
    const data = asRecord(await fetchJson(url, globalThis.fetch.bind(globalThis), signal))
    const locations = Array.isArray(data.results)
      ? data.results.map(parseLocation).flatMap((location) => location ? [location] : []) : []
    if (locationCache.size > 24) locationCache.clear()
    locationCache.set(key, locations)
    return locations
  } catch (error) {
    signal?.throwIfAborted()
    const suggestions = offlineResults(query, language)
    if (suggestions.length) return suggestions
    throw error
  }
}

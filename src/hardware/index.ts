import type { HardwareCandidate, HardwareProfile } from './types'

export type { HardwareCandidate, HardwareProfile, HardwarePerformancePoint, HardwareSource, HardwareSpec, HardwareSpecifications } from './types'
export { applyHardwareProfile } from './performance'

interface ResearchOptions {
  signal?: AbortSignal
  force?: boolean
}

interface CacheEntry<T> {
  cachedAt: number
  value: T
}

const DAY = 86_400_000
let openDatabase: Promise<IDBDatabase> | undefined

function database() {
  openDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('heliopilot-equipment', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('research')
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); openDatabase = undefined }
      resolve(request.result)
    }
    request.onerror = () => { openDatabase = undefined; reject(request.error) }
  })
  return openDatabase
}

async function readCache<T>(key: string) {
  try {
    const db = await database()
    return await new Promise<CacheEntry<T> | undefined>((resolve, reject) => {
      const request = db.transaction('research').objectStore('research').get(key)
      request.onsuccess = () => resolve(request.result as CacheEntry<T> | undefined)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined
  }
}

async function writeCache<T>(key: string, value: T) {
  try {
    const db = await database()
    const transaction = db.transaction('research', 'readwrite')
    transaction.objectStore('research').put({ cachedAt: Date.now(), value }, key)
  } catch {
    // The verified profile can still be saved by the simulation settings store.
  }
}

function isCandidate(value: unknown): value is HardwareCandidate {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<HardwareCandidate>
  return [entry.id, entry.manufacturer, entry.model, entry.sourceUrl].every((field) => typeof field === 'string' && field.length > 0)
    && Boolean(entry.sourceUrl?.startsWith('https://'))
}

function isProfile(value: unknown): value is HardwareProfile {
  if (!isCandidate(value)) return false
  const profile = value as Partial<HardwareProfile>
  return typeof profile.retrievedAt === 'string' && !!profile.specs && Array.isArray(profile.points) && Array.isArray(profile.sources)
    && Array.isArray(profile.missing) && Array.isArray(profile.assumptions)
}

export class HardwareResearchUnavailable extends Error {
  constructor() { super('Equipment research is unavailable') }
}

async function request<T>(url: string, key: string, freshFor: number, valid: (value: unknown) => value is T, options: ResearchOptions): Promise<T> {
  const cached = await readCache<T>(key)
  options.signal?.throwIfAborted()
  if (!options.force && cached && Date.now() - cached.cachedAt < freshFor && valid(cached.value)) return cached.value
  try {
    const timeout = AbortSignal.timeout(11_000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    const response = await fetch(url, { signal, headers: { accept: 'application/json' } })
    if (!response.ok) throw new HardwareResearchUnavailable()
    const data: unknown = await response.json()
    if (!valid(data)) throw new HardwareResearchUnavailable()
    void writeCache(key, data)
    return data
  } catch (error) {
    if (options.signal?.aborted) throw error
    if (cached && valid(cached.value)) return cached.value
    throw new HardwareResearchUnavailable()
  }
}

export async function searchHeatPumps(query: string, options: ResearchOptions = {}) {
  const cleaned = query.trim().replace(/\s+/g, ' ')
  if (cleaned.length < 3) return []
  const params = new URLSearchParams({ q: cleaned })
  return request(`/api/hardware/search?${params}`, 'search:' + cleaned.toLowerCase(), DAY,
    (value): value is HardwareCandidate[] => Array.isArray(value) && value.every(isCandidate), options)
}

export async function researchHeatPump(candidate: HardwareCandidate, options: ResearchOptions = {}) {
  const params = new URLSearchParams({ id: candidate.id })
  if (options.force) params.set('refresh', '1')
  return request(`/api/hardware/profile?${params}`, 'profile:' + candidate.id, 30 * DAY,
    (value): value is HardwareProfile => isProfile(value) && value.id === candidate.id, options)
}

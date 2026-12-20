export interface CachedForecastPayload {
  updatedAt: number
  models: string[]
  payload: unknown
}

export interface WeatherCache {
  get(key: string): Promise<CachedForecastPayload | undefined>
  put(key: string, value: CachedForecastPayload): Promise<void>
}

const DATABASE = 'heliopilot-weather-v1'
const STORE = 'forecasts'
const MAX_CACHE_AGE_MS = 3 * 24 * 60 * 60 * 1000

export class IndexedDbWeatherCache implements WeatherCache {
  #memory = new Map<string, CachedForecastPayload>()
  #opening: Promise<IDBDatabase | null> | undefined

  #open() {
    if (this.#opening) return this.#opening
    this.#opening = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null)
      try {
        const request = indexedDB.open(DATABASE, 1)
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore(STORE)
          store.createIndex('updatedAt', 'updatedAt')
        }
        request.onsuccess = () => {
          const database = request.result
          database.onversionchange = () => {
            database.close()
            this.#opening = undefined
          }
          resolve(database)
        }
        request.onerror = () => resolve(null)
        request.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    return this.#opening
  }

  #remember(key: string, value: CachedForecastPayload) {
    this.#memory.delete(key)
    this.#memory.set(key, value)
    if (this.#memory.size > 12) {
      const oldest = this.#memory.keys().next().value
      if (oldest !== undefined) this.#memory.delete(oldest)
    }
  }

  async get(key: string): Promise<CachedForecastPayload | undefined> {
    const remembered = this.#memory.get(key)
    if (remembered !== undefined) return remembered
    const database = await this.#open()
    if (!database) return undefined
    return new Promise((resolve) => {
      try {
        const request = database.transaction(STORE).objectStore(STORE).get(key)
        request.onsuccess = () => {
          const result = request.result as CachedForecastPayload | undefined
          if (result !== undefined) this.#remember(key, result)
          resolve(result)
        }
        request.onerror = () => resolve(undefined)
      } catch {
        resolve(undefined)
      }
    })
  }

  async put(key: string, value: CachedForecastPayload): Promise<void> {
    this.#remember(key, value)
    const database = await this.#open()
    if (!database) return
    return new Promise((resolve) => {
      try {
        const transaction = database.transaction(STORE, 'readwrite')
        const store = transaction.objectStore(STORE)
        store.put(value, key)
        const expired = IDBKeyRange.upperBound(value.updatedAt - MAX_CACHE_AGE_MS)
        const cursorRequest = store.index('updatedAt').openCursor(expired)
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result
          if (!cursor) return
          cursor.delete()
          cursor.continue()
        }
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  }
}

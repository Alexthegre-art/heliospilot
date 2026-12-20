import type { Preferences, PredictionSample, Speed, WeatherOverride } from '../app/types'
import type { Config, DayMetrics, SimulationState, WeatherForecast } from '../core/types'
import type { CalibrationState } from '../adaptive'

export interface SavedSimulation {
  version: 1
  config: Config
  preferences: Preferences
  onboarded: boolean
  setupMode?: 'demo' | 'setup'
  adminRevision?: string
  state: SimulationState
  startAt: number
  baselineState: SimulationState
  baselineConfig: Config
  baselineForecast: WeatherForecast
  presetId: string | null
  speed: Speed
  forecast: WeatherForecast
  weatherOverride: WeatherOverride | null
  history: Record<string, DayMetrics>
  historyThrough?: Record<string, number>
  samples: PredictionSample[]
  pendingDrawL: number
  urgentL: number
  calibrations?: Record<string, CalibrationState>
}

let connection: Promise<IDBDatabase> | undefined
let writes = Promise.resolve()

function openDatabase() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('heliopilot-simulation', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('household')
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close()
          connection = undefined
        }
        resolve(request.result)
      }
      request.onerror = () => reject(request.error)
    })
  }
  return connection
}

export async function restoreSimulation(): Promise<SavedSimulation | undefined> {
  try {
    const database = await openDatabase()
    const saved = await new Promise<SavedSimulation | undefined>((resolve, reject) => {
      const request = database.transaction('household').objectStore('household').get('current')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    return saved?.version === 1 ? saved : undefined
  } catch {
    return undefined
  }
}

export function saveSimulation(saved: SavedSimulation) {
  writes = writes.catch(() => undefined).then(async () => {
    const database = await openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('household', 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
      transaction.objectStore('household').put(saved, 'current')
    })
  })
  return writes
}

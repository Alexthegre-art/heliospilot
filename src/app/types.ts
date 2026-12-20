import type { ComparisonResult, Config, DayMetrics, Plan, SimulationState, WeatherForecast, WeatherHour } from '../core/types'
import type { CalibrationState } from '../adaptive'
import type { ControllerReading } from '../hardware/controllerStatus'

export type Language = 'el' | 'en'
export type Screen = 'home' | 'forecast' | 'projection' | 'schedule' | 'settings' | 'history' | 'comparison' | 'lab'
export type Theme = 'system' | 'light' | 'dark'
export type Speed = 1 | 10 | 60 | 120
export type WeatherOverride = Partial<Pick<WeatherHour, 'temperatureC' | 'tiltedWm2' | 'cloudCoverPct'>>

export interface Preferences {
  language: Language
  theme: Theme
  transparency: boolean
  contrast: boolean
}

export interface PredictionSample {
  at: number
  predictedUpperC: number | null
  poweredSolarKWh: number
  simulatedUpperC: number
  simulatedLowerC: number
  heatPumpHours: number
  electricityKWh: number
  requestedL: number
  errorC: number | null
  costEUR?: number
  resistanceHours?: number
  heatPumpThermalKWh?: number
  heatPumpElectricityKWh?: number
  outdoorC?: number
  waterC?: number
  targetC?: number
  localHour?: number
}

export interface ShellProps extends Preferences {
  config: Config
  state: SimulationState
  forecast: WeatherForecast
  plan: Plan
  planning: boolean
  weatherLoading: boolean
  weatherOverride: WeatherOverride | null
  history: Record<string, DayMetrics>
  samples: PredictionSample[]
  historyThrough?: Record<string, number>
  calibration?: CalibrationState
  busy: boolean
  playing: boolean
  speed: Speed
  presetId: string | null
  simulationStartAt: number
  pendingDrawL: number
  urgentL: number
  boostBaselineKWh: number | null
  installAvailable: boolean
  controllerReading: ControllerReading | null
  liveHousehold: boolean
  canShareSetup: boolean
  sharedSetupStatus: 'idle' | 'saving' | 'saved' | 'failed' | 'conflict'
  canResetSetup: boolean
  canSaveSharedSetup: boolean
  saveSharedSetup: () => void
  resetSetup: () => void
  setPreferences: (preferences: Partial<Preferences>) => void
  setConfig: (config: Config) => void
  navigate: (screen: Screen) => void
  refreshWeather: () => void
  play: () => void
  pause: () => void
  step: () => void
  restart: () => void
  applyPreset: (id: string) => void
  clearPreset: () => void
  jumpTo: (at: number) => void
  completeDay: () => void
  setSpeed: (speed: Speed) => void
  setTank: (upperC: number, lowerC: number) => void
  setWeatherOverride: (override: WeatherOverride | null) => void
  addDraw: (liters: number) => void
  requestBoost: () => void
  cancelBoost: () => void
  compare: () => Promise<ComparisonResult[]>
  importObservations: (text: string, quality: 'simulated' | 'imported') => Promise<void>
  resetLearning: () => void
  install: () => void
}

import type { BoxProjection } from './boxProjection'
import type { BoxEnergyStats } from './boxEnergyStats'

export interface LiveSolarEstimate {
  estimatedKW: number
  estimateSource: 'forecast' | 'tank-assisted'
  recentMinutes?: number
  dayStoredHeat?: { from: number; until: number; kWh: number }
}

export interface BoxPumpLearning {
  factor: number
  samples: number
  samplesToday?: number
  lastObservationAt?: number
  lastRisePerHour?: number
  validation?: { samples: number; baselineErrorCPerHour: number; learnedErrorCPerHour: number }
}

export interface BoxPlannerStatus {
  state: 'setup' | 'temperature' | 'forecast' | 'planned' | 'unavailable'
  checkedAt: number
  tankC?: number
  firstHeatPumpAt?: number | null
  firstResistanceAt?: number | null
  targetAt?: number | null
  targetEndAt?: number
  pumpLearning?: BoxPumpLearning
  projection?: BoxProjection
  todayEnergy?: BoxEnergyStats
  pausedUntil?: number
  feasible?: boolean
  resistanceArmed?: boolean
  heatPumpArmed?: boolean
  heatPumpQuietHours?: { from: string; until: string }
  forecastAt?: number
  forecastSource?: 'live' | 'cached'
  solar?: Partial<LiveSolarEstimate> & { kWh: number; forecastIrradiance?: number; samples: number; samplesToday?: number; bands: number; lastObservation?: { at: number; radiation: number; riseC?: number } }
}


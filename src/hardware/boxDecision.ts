import type { PlanReason, WeatherForecast } from '../core/types'
import type { BoxPumpLearning } from './boxPlannerStatus'

export type HeatingStrategy = 'configured' | 'pump-solar' | 'resistance-improves' | 'resistance-no-improvement'
export type HeatingBlock = 'approval' | 'quiet-hours' | 'target-mismatch' | 'device-unavailable' | 'tank-limit'
export type BoxDecision = {
  at: number
  state: 'setup' | 'temperature' | 'forecast' | 'planned' | 'unavailable'
  plan?: {
    revision: string
    tankC: number
    targetC: number | null
    targetAt: number | null
    firstPumpAt: number | null
    firstRelayAt: number | null
    pumpNow: boolean
    relayNow: boolean
    pumpBlock?: HeatingBlock
    relayOnlyFallback: boolean
    reason: PlanReason
    strategy: HeatingStrategy
    forecastAt: number
    confidence: WeatherForecast['confidence']
    outdoorC: number | null
    solarBeforeTargetKWh: number
    solarSamples: number
    pumpLearning?: BoxPumpLearning
    solarResponse: { irradiance: number; factor: number; calibrated: boolean }[]
    expectedC: number | null
    adverseC: number | null
    service?: { covered: number; adverseCovered: number; total: number }
  }
}

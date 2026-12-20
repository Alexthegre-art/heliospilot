import type { HeatingStrategy } from './boxDecision'

export type HeatSource = 'solar' | 'pump' | 'resistance'

export interface BoxProjection {
  at: number
  dayEndsAt: number
  tankC: number
  endC: number | null
  strategy: HeatingStrategy
  forecastConfidence: 'low' | 'medium' | 'high'
  expectedDrawL: number
  sources: Record<HeatSource, { minutes: number; thermalKWh: number; electricKWh: number; temperatureEquivalentC: number }>
  timeline: { source: HeatSource; startAt: number; endAt: number; minutes: number; thermalKWh: number }[]
  target?: {
    startAt: number
    endAt: number
    targetC: number
    predictedStartC: number | null
    predictedEndC: number | null
    conservativeStartC: number | null
    expectedCovered: number
    conservativeCovered: number
    checkpoints: number
  }
}

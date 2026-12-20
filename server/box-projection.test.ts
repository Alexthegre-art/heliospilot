import { expect, it } from 'vitest'
import { blankMetrics, defaultConfig, STEP_MS } from '../src/core/config'
import type { PlanStep } from '../src/core/types'
import { projectBoxDay } from './box-projection'

it('projects only the remainder of the local day and keeps thermal and electric energy distinct', () => {
  const midnight = Date.UTC(2026, 11, 9, 22)
  const now = midnight - 17 * 60_000
  const step = (at: number, tankC: number, pumpHours: number): PlanStep => ({
    at, tank: { upperC: tankC, lowerC: tankC }, action: { heatPump: true, resistance: false },
    weather: { at, temperatureC: 8, cloudCoverPct: 0, tiltedWm2: 0, directWm2: 0, diffuseWm2: 0,
      shortwaveWm2: 0, windKmh: 0, humidityPct: 0 },
    rateEURPerKWh: .25, demandL: 0, availableL: 100,
    metrics: { ...blankMetrics(), heatPumpHours: pumpHours, heatPumpKWh: pumpHours * 6, heatPumpElectricityKWh: pumpHours * 2 } as PlanStep['metrics'],
  })
  const plan = { steps: [step(now, 51, 2 / 60), step(midnight - STEP_MS, 54, .25), step(midnight, 56, .25)], projections: [] }
  const outlook = projectBoxDay(defaultConfig, plan, now, 50, 'pump-solar', 'medium')
  expect(outlook).toMatchObject({ dayEndsAt: midnight, tankC: 50, endC: 54 })
  expect(outlook.sources.pump.minutes).toBeCloseTo(17)
  expect(outlook.sources.pump.thermalKWh).toBeCloseTo(1.7)
  expect(outlook.sources.pump.electricKWh).toBeCloseTo(17 / 30)
  expect(outlook.timeline).toHaveLength(1)
  expect(outlook.timeline[0]).toMatchObject({ startAt: now, endAt: midnight, source: 'pump' })
})

import { STEP_MS, WATER_KWH_PER_L_K } from '../src/core/config'
import { endOfDay } from '../src/core/time'
import type { Config, Plan, WeatherForecast } from '../src/core/types'
import type { HeatingStrategy } from '../src/hardware/boxDecision'
import type { BoxProjection, HeatSource } from '../src/hardware/boxProjection'

const sources = ['solar', 'pump', 'resistance'] as const
const empty = () => ({ minutes: 0, thermalKWh: 0, electricKWh: 0, temperatureEquivalentC: 0 })

export function projectBoxDay(config: Config, plan: Pick<Plan, 'steps' | 'temperature' | 'projections'>, at: number, tankC: number, strategy: HeatingStrategy,
  forecastConfidence: WeatherForecast['confidence']): BoxProjection {
  const dayEndsAt = endOfDay(at, config.location.timeZone)
  const totals = { solar: empty(), pump: empty(), resistance: empty() }
  const timeline: BoxProjection['timeline'] = []
  const running: Partial<Record<HeatSource, BoxProjection['timeline'][number]>> = {}
  const capacity = config.tank.capacityL * WATER_KWH_PER_L_K
  const today = plan.steps.filter(step => step.at >= at && step.at < dayEndsAt)
  for (const step of today) {
    const { metrics } = step
    const endAt = (Math.floor(step.at / STEP_MS) + 1) * STEP_MS
    const output = {
      solar: { thermal: metrics.solarKWh, electric: 0, minutes: metrics.solarHours * 60 },
      pump: { thermal: metrics.heatPumpKWh, electric: metrics.heatPumpElectricityKWh, minutes: metrics.heatPumpHours * 60 },
      resistance: { thermal: metrics.resistanceKWh, electric: metrics.resistanceElectricityKWh, minutes: metrics.resistanceHours * 60 },
    }
    for (const source of sources) {
      const { thermal, electric, minutes } = output[source]
      const total = totals[source]
      total.thermalKWh += thermal
      total.electricKWh += electric
      total.minutes += minutes
      if (thermal <= 1e-8) continue
      const previous = running[source]
      if (previous?.endAt === step.at) {
        previous.endAt = endAt
        previous.thermalKWh += thermal
        previous.minutes += minutes
      } else {
        const segment = { source, startAt: step.at, endAt, thermalKWh: thermal, minutes }
        running[source] = segment
        timeline.push(segment)
      }
    }
  }
  for (const source of sources) totals[source].temperatureEquivalentC = totals[source].thermalKWh / capacity
  const window = plan.temperature
  const last = today.at(-1)
  return {
    at, dayEndsAt, tankC, endC: last && dayEndsAt - last.at <= STEP_MS ? last.tank.upperC : null,
    strategy, forecastConfidence, expectedDrawL: today.reduce((sum, step) => sum + step.demandL, 0), sources: totals,
    timeline: timeline.filter(segment => segment.thermalKWh >= .01).sort((a, b) => a.startAt - b.startAt),
    target: window ? { startAt: window.startAt, endAt: window.endAt, targetC: window.targetC,
      predictedStartC: window.predictedAtStartC,
      predictedEndC: plan.steps.find(step => step.at < window.endAt && step.at >= window.endAt - STEP_MS)?.tank.upperC ?? null,
      conservativeStartC: plan.projections.find(scenario => scenario.scenario === 'adverse')?.predictedAtStartC ?? null,
      expectedCovered: window.service.compliantCheckpoints, conservativeCovered: window.conservativeService.compliantCheckpoints,
      checkpoints: window.service.checkpoints,
    } : undefined,
  }
}

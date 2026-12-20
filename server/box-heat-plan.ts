import { calculatePlan } from '../src/core/optimization'
import type { Config, Plan, PlanOptions, SimulationState, WeatherForecast } from '../src/core/types'
import type { HeatingStrategy } from '../src/hardware/boxDecision'

function serviceScore(plan: Plan) {
  if (!plan.temperature) return [Number(!plan.feasible), plan.shortfallL, plan.riskShortfallL]
  const { service, conservativeService } = plan.temperature
  return [service.checkpoints - service.compliantCheckpoints, conservativeService.checkpoints - conservativeService.compliantCheckpoints,
    service.belowDegreeHours + service.aboveDegreeHours, conservativeService.belowDegreeHours + conservativeService.aboveDegreeHours]
}

export function improvesService(candidate: Plan, preferred: Plan) {
  const baseline = serviceScore(preferred)
  const changes = serviceScore(candidate).map((value, index) => value - baseline[index])
  return (changes.find((change, index) => Math.abs(change) >= (candidate.temperature && index >= 2 ? .25 : .02)) ?? 0) < 0
}

export function planBoxHeating(config: Config, state: SimulationState, forecast: WeatherForecast, options: PlanOptions): { plan: Plan; strategy: HeatingStrategy } {
  if (!config.resistance.enabled || !config.heatPump.enabled) {
    return { plan: calculatePlan(config, state, forecast, options), strategy: 'configured' }
  }
  const primary = calculatePlan({ ...config, resistance: { ...config.resistance, enabled: false } }, state, forecast, options)
  if (primary.feasible && serviceScore(primary).every(value => value < .02)) return { plan: primary, strategy: 'pump-solar' }

  const target = primary.temperature
  const withBackup = (leadMinutes: number, incumbent: Plan) => calculatePlan(config, state, forecast, {
    ...options, incumbent: incumbent.steps.map(step => step.action),
    resistanceAllowedAt: at => (options.resistanceAllowedAt?.(at) ?? true) &&
      (!target || (at >= target.startAt - leadMinutes * 60_000 && at < target.endAt)),
  })
  const brief = withBackup(15, primary)
  let selected = improvesService(brief, primary) ? brief : primary
  if (target && state.at < target.startAt - 15 * 60_000 && serviceScore(selected).some(value => value >= .02)) {
    const expanded = withBackup(45, selected)
    if (improvesService(expanded, selected)) selected = expanded
  }
  return { plan: selected, strategy: selected === primary ? 'resistance-no-improvement' : 'resistance-improves' }
}

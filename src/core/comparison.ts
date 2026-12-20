import { addMetrics, blankMetrics, STEP_MS } from './config'
import { calculatePlan } from './optimization'
import { presetDemandL, revisedPresetForecast, type PresetId } from './presets'
import { combinedAction, idleAction, plantStep, pumpAction, resistanceAction, type PlantState } from './simulation'
import { demandSchedule, endOfDay, intervalTariffAt, localMinute, temperatureSchedule, weatherAt } from './time'
import type { TemperatureTarget } from './temperature'
import type { Action, ComparisonResult, Config, DayMetrics, SimulationState, StepMetrics, StrategyId, WeatherForecast } from './types'

const strategies: { id: StrategyId; equipment: ComparisonResult['equipment'] }[] = [
  { id: 'electric', equipment: 'resistance' },
  { id: 'fixed', equipment: 'heatPump' },
  { id: 'extended', equipment: 'heatPump' },
  { id: 'reactive', equipment: 'hybrid' },
  { id: 'solarReactive', equipment: 'solarHybrid' },
  { id: 'predictive', equipment: 'solarHybrid' },
]

export function effectiveCOP(metrics: DayMetrics): number | null {
  return metrics.heatPumpElectricityKWh > 1e-8 ? metrics.heatPumpKWh / metrics.heatPumpElectricityKWh : null
}

export function servicePercent(metrics: DayMetrics): number {
  return metrics.requestedL > 0 ? Math.min(100, metrics.deliveredL / metrics.requestedL * 100) : 100
}

export function savingsPercent(baseline: DayMetrics, optimized: DayMetrics): number | null {
  const saved = savingsKWh(baseline, optimized)
  return saved === null || baseline.electricityKWh <= 1e-8 ? null : saved / baseline.electricityKWh * 100
}

export function temperatureCompliancePercent(metrics: DayMetrics): number | null {
  const service = metrics.temperatureService
  return service && service.checkpoints > 0 ? Math.min(100, 100 * service.compliantCheckpoints / service.checkpoints) : null
}

export function hasEquivalentService(baseline: DayMetrics, optimized: DayMetrics): boolean {
  // Compare liters within numerical precision and require both sides to meet every temperature checkpoint.
  const left = baseline.temperatureService
  const right = optimized.temperatureService
  const checkpoints = left?.checkpoints ?? 0
  return Math.abs(baseline.requestedL - optimized.requestedL) <= .01
    && Math.abs(baseline.deliveredL - optimized.deliveredL) <= .01
    && Math.max(baseline.requestedL - baseline.deliveredL, optimized.requestedL - optimized.deliveredL) <= .01
    && checkpoints === (right?.checkpoints ?? 0)
    && (checkpoints === 0 || left?.compliantCheckpoints === checkpoints && right?.compliantCheckpoints === checkpoints)
}

export function savingsKWh(baseline: DayMetrics, optimized: DayMetrics): number | null {
  return hasEquivalentService(baseline, optimized) ? baseline.electricityKWh - optimized.electricityKWh : null
}

export function costSavingsEUR(baseline: DayMetrics, optimized: DayMetrics): number | null {
  return hasEquivalentService(baseline, optimized) ? baseline.costEUR - optimized.costEUR : null
}

interface ComparisonOptions {
  hours?: number
  presetId?: PresetId | null
  adjustForecast?: (forecast: WeatherForecast) => WeatherForecast
  strategyIds?: StrategyId[]
  heatPumpAllowedAt?: (at: number) => boolean
  effectivePumpOutputFactor?: number
  liveHeatSetpointC?: number
  maintenanceBandC?: number
}

function conventionalAction(strategy: StrategyId, config: Config, plant: PlantState, at: number, outdoorC: number,
  resistanceOn: boolean, active: TemperatureTarget | undefined, upcoming: TemperatureTarget | undefined): Action {
  if (strategy === 'fixed' || strategy === 'extended') {
    const extended = strategy === 'extended'
    const minute = localMinute(at, config.location.timeZone)
    const withinWindow = minute >= (extended ? 17 : 18) * 60 && minute < (extended ? 23 : 20) * 60
    return withinWindow ? pumpAction : idleAction
  }
  const mode = config.conventional?.mode ?? 'timer'
  const hasTemperatureSchedule = config.household.windows.some(({ targetC }) => Number.isFinite(targetC))
  const leadMs = Math.max(0, config.conventional?.leadMinutes ?? 90) * 60_000
  const approaching = upcoming && upcoming.startAt - at <= leadMs
  if (hasTemperatureSchedule && mode === 'timer' && !active && !approaching) return idleAction
  const setpointC = Math.min(config.tank.maxC, active?.targetC
    ?? upcoming?.targetC ?? config.household.windows.find(({ targetC }) => Number.isFinite(targetC))?.targetC
    ?? config.household.showerC + 12)
  const usingThermostat = active || !approaching
  const hysteresis = Math.max(0, config.conventional?.hysteresisC ?? (hasTemperatureSchedule ? 2 : 5))
  const callForHeat = plant.tank.upperC < setpointC - (plant.heatPumpOn || resistanceOn || !usingThermostat ? 0 : hysteresis)
  if (!callForHeat) return idleAction
  const limited = (action: Action) => hasTemperatureSchedule ? { ...action, heatLimitC: setpointC } : action
  if (strategy === 'electric') return limited(resistanceAction)
  const pumpOperable = config.heatPump.enabled && outdoorC >= config.heatPump.minOutdoorC && outdoorC <= config.heatPump.maxOutdoorC
  if (!pumpOperable) return limited(resistanceAction)
  return limited(plant.tank.upperC < config.household.showerC - 2 ? combinedAction : pumpAction)
}

/** Use identical initial conditions, weather, thermal model, demand and tariffs across controllers. */
export function runComparison(config: Config, initialState: SimulationState, forecast: WeatherForecast, options: ComparisonOptions = {}): ComparisonResult[] {
  const timeZone = config.location.timeZone
  const until = options.hours === undefined ? endOfDay(initialState.at, timeZone) : initialState.at + Math.min(48, Math.max(0, options.hours)) * 3_600_000
  const count = Math.ceil((until - initialState.at) / STEP_MS)
  const targets = temperatureSchedule(config, initialState.at, count)
  const upcomingTargets = targets.slice()
  for (let index = count - 2; index >= 0; index -= 1) upcomingTargets[index] ??= upcomingTargets[index + 1]
  let latest = forecast
  let adjusted = options.adjustForecast?.(latest) ?? latest
  const schedule = demandSchedule(config, initialState.at, count).map((demandL, index) => {
    const at = initialState.at + index * STEP_MS
    const revision = options.presetId ? revisedPresetForecast(options.presetId, latest, at) : latest
    if (revision !== latest) {
      latest = revision
      adjusted = options.adjustForecast?.(revision) ?? revision
    }
    const surpriseL = presetDemandL(options.presetId, config, at)
    const target = targets[index]
    const band = options.maintenanceBandC
    const temperatureTarget = target && band !== undefined ? { ...target,
      minC: Math.max(target.minC, target.targetC - band), maxC: Math.min(target.maxC, target.targetC + band),
      startMaxC: Math.min(target.maxC, target.targetC + band),
    } : target
    const context = { at, demandL: demandL + surpriseL, rate: intervalTariffAt(config.tariff, at, timeZone), weather: weatherAt(adjusted.hours, at),
      temperatureTarget, heatPumpAllowed: options.heatPumpAllowedAt?.(at),
      effectivePumpOutputFactor: options.effectivePumpOutputFactor, liveHeatSetpointC: options.liveHeatSetpointC }
    return { context, forecastAtStep: adjusted, surpriseL, upcoming: upcomingTargets[index] }
  })
  return strategies.filter(({ id }) => !options.strategyIds || options.strategyIds.includes(id)).map(({ id, equipment }) => {
    const system = {
      ...config,
      solar: { ...config.solar, enabled: config.solar.enabled && equipment === 'solarHybrid' },
      resistance: { ...config.resistance, enabled: config.resistance.enabled && equipment !== 'heatPump' },
      heatPump: { ...config.heatPump, enabled: config.heatPump.enabled && equipment !== 'resistance' },
    }
    let plant: PlantState = { ...initialState, heatPumpOn: system.heatPump.enabled && initialState.heatPumpOn }
    let metrics = blankMetrics()
    let last: StepMetrics | null = initialState.last
    let incumbent: Action[] | undefined
    for (const { context, forecastAtStep, surpriseL, upcoming } of schedule) {
      let action: Action
      if (id === 'predictive') {
        const plan = calculatePlan(system, { ...plant, at: context.at, last, ledger: {} }, forecastAtStep,
          { alternatives: false, horizonHours: Math.min(24, (until - context.at) / 3_600_000), extraDemandL: surpriseL, incumbent })
        action = plan.steps[0].action
        incumbent = plan.steps.slice(1).map((step) => step.action)
      } else {
        const available = context.heatPumpAllowed === false ? { ...system, heatPump: { ...system.heatPump, enabled: false } } : system
        action = conventionalAction(id, available, plant, context.at, context.weather.temperatureC, last?.action.resistance ?? false, context.temperatureTarget, upcoming)
      }
      const result = plantStep(system, plant, context, action)
      plant = result.next
      metrics = addMetrics(metrics, result.metrics)
      last = result.metrics
    }
    return { ...metrics, id, equipment, servicePct: servicePercent(metrics), effectiveCOP: effectiveCOP(metrics) }
  })
}

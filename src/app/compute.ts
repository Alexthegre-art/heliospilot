import { advance, calculatePlan, localMinute, presetDemandL, revisedPresetForecast, runComparison, usableWaterL } from '../core'
import { calibrateReplay, parseObservationFile } from '../adaptive'
import type { CalibrationState } from '../adaptive'
import type { PresetId } from '../core'
import type { Action, ComparisonResult, Config, Plan, SimulationState, WeatherForecast } from '../core/types'
import type { PredictionSample, WeatherOverride } from './types'
import { solarPosition } from '../weather/solar'

interface Scenario {
  config: Config
  state: SimulationState
  forecast: WeatherForecast
  presetId: PresetId | null
  weatherOverride: WeatherOverride | null
}

interface PlanInput extends Scenario {
  urgentL: number
  extraDemandL: number
  incumbent?: readonly Action[]
}

export type ComputeTask =
  | ({ kind: 'plan' } & PlanInput)
  | ({ kind: 'compare' } & Scenario)
  | ({ kind: 'advance'; target: number; plan?: Plan } & PlanInput)
  | { kind: 'calibrate'; config: Config; calibration: CalibrationState; text: string; quality: 'simulated' | 'imported' }
  | { kind: 'calibrate'; config: Config; calibration: CalibrationState; text: string; quality: 'measured'; asOf: number }

export interface Rollout {
  state: SimulationState
  samples: PredictionSample[]
  urgentL: number
  forecast: WeatherForecast
}

export type ComputeResult = Plan | ComparisonResult[] | Rollout | CalibrationState

export function overrideForecast(forecast: WeatherForecast, override: WeatherOverride | null, config: Config): WeatherForecast {
  if (!override) return forecast
  const surface = { ...config.location, ...config.solar }
  const apply = (hours: WeatherForecast['hours']) => hours.map((hour) => ({
    ...hour, ...override,
    tiltedWm2: override.tiltedWm2 === undefined ? hour.tiltedWm2
      : solarPosition(hour.at + 1_800_000, surface).cosZenith > 0 ? override.tiltedWm2 : 0,
  }))
  return { ...forecast, hours: apply(forecast.hours), optimistic: apply(forecast.optimistic), conservative: apply(forecast.conservative) }
}

export function compute(task: ComputeTask): ComputeResult {
  if (task.kind === 'calibrate') {
    const observations = parseObservationFile(task.text)
    return calibrateReplay(task.config, task.calibration,
      task.quality === 'measured' ? observations.filter(({ endAt }) => endAt <= task.asOf) : observations, task.quality)
  }
  const { config, presetId, weatherOverride } = task
  let forecast = task.forecast
  if (task.kind === 'compare') {
    return runComparison(config, task.state, forecast, {
      presetId,
      adjustForecast: (series) => overrideForecast(series, weatherOverride, config),
    })
  }
  const demandAt = (at: number) => presetId ? presetDemandL(presetId, config, at) : 0
  const updateForecast = (at: number) => {
    if (presetId) forecast = revisedPresetForecast(presetId, forecast, at)
  }
  updateForecast(task.state.at)
  if (task.kind === 'plan') {
    return calculatePlan(config, task.state, overrideForecast(forecast, weatherOverride, config), {
      urgentL: task.urgentL, extraDemandL: task.extraDemandL + demandAt(task.state.at), incumbent: task.incumbent,
    })
  }

  let state = task.state
  let urgentL = task.urgentL
  let extraDemandL = task.extraDemandL
  let plan = task.plan
  let incumbent = task.incumbent
  let rawForecast = forecast
  let adjusted = overrideForecast(forecast, weatherOverride, config)
  const samples: PredictionSample[] = []
  while (state.at < task.target && samples.length < 196) {
    updateForecast(state.at)
    if (rawForecast !== forecast) {
      adjusted = overrideForecast(forecast, weatherOverride, config)
      rawForecast = forecast
      plan = undefined
    }
    const demand = extraDemandL + demandAt(state.at)
    const projection = plan ?? calculatePlan(config, state, adjusted, { urgentL, extraDemandL: demand, alternatives: false, incumbent })
    const immediate = projection.steps[0]
    const waterC = state.tank.lowerC
    const localHour = localMinute(state.at, config.location.timeZone) / 60
    state = advance(config, state, adjusted, immediate?.action ?? { heatPump: false, resistance: false }, { extraDemandL: demand })
    const predictedUpperC = immediate?.tank.upperC ?? null
    samples.push({
      at: state.at,
      predictedUpperC,
      poweredSolarKWh: state.last?.solarKWh ?? 0,
      simulatedUpperC: state.tank.upperC,
      simulatedLowerC: state.tank.lowerC,
      heatPumpHours: state.last?.heatPumpHours ?? 0,
      electricityKWh: state.last?.electricityKWh ?? 0,
      costEUR: state.last?.costEUR,
      resistanceHours: state.last?.resistanceHours,
      heatPumpThermalKWh: state.last?.heatPumpKWh,
      heatPumpElectricityKWh: state.last?.heatPumpElectricityKWh,
      outdoorC: state.last?.weather.temperatureC,
      waterC,
      localHour,
      targetC: immediate?.temperatureTarget?.targetC,
      requestedL: state.last?.requestedL ?? 0,
      errorC: predictedUpperC === null ? null : state.tank.upperC - predictedUpperC,
    })
    if (urgentL > 0 && (config.household.showerC <= config.tank.inletC || usableWaterL(config, state.tank) >= urgentL - .01)) urgentL = 0
    extraDemandL = 0
    incumbent = projection.steps.slice(1).map(({ action }) => action)
    plan = undefined
  }
  updateForecast(state.at)
  return { state, samples, urgentL, forecast }
}

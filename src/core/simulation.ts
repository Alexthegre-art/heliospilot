import { addMetrics, applyTankTemperatures, blankMetrics, clamp, STEP_HOURS, STEP_MINUTES, STEP_MS } from './config'
import { VirtualElectricHeater, VirtualSolarCollector } from './devices'
import { extractHotWater, heatLayer, heatPumpThermal, transferHeat, usableWaterL } from './physics'
import { dayKey, demandAt, intervalTariffAt, temperatureSchedule, weatherAt } from './time'
import { gradeTemperature, type TemperatureTarget } from './temperature'
import { electricityCostEUR } from './cost'
import type { Action, AdvanceOptions, Config, SimulationState, StepMetrics, TankState, WeatherForecast, WeatherHour } from './types'

export const idleAction: Action = { heatPump: false, resistance: false }
export const pumpAction: Action = { heatPump: true, resistance: false }
export const resistanceAction: Action = { heatPump: false, resistance: true }
export const combinedAction: Action = { heatPump: true, resistance: true }

export type PlantState = Pick<SimulationState, 'tank' | 'heatPumpOn' | 'heatPumpRunSteps' | 'heatPumpOffSteps'>

export interface StepContext {
  at: number
  weather: WeatherHour
  demandL: number
  rate: number
  temperatureTarget?: TemperatureTarget
  hardwareRiskWeight?: number
  heatPumpAllowed?: boolean
  resistanceAllowed?: boolean
  durationHours?: number
  effectivePumpOutputFactor?: number
  liveHeatSetpointC?: number
}

interface PassiveResult {
  tank: TankState
  lossKWh: number
  ambientGainKWh: number
  solarKWh: number
  collectorEfficiency: number
  heatingAllowed: boolean
  startingC: number
}

export function passiveStep(config: Config, plant: PlantState, context: StepContext): PassiveResult {
  const heatingAllowed = Number.isFinite(plant.tank.upperC) && Number.isFinite(plant.tank.lowerC)
  const start = applyTankTemperatures(config, plant.tank)
  const duration = context.durationHours ?? STEP_HOURS
  const loss = transferHeat(config.tank, start, duration)
  const solar = VirtualSolarCollector.estimate(config.solar, loss.tank, context.weather)
  const collected = heatLayer(config.tank, loss.tank, 'lowerC', solar.powerKW * duration)
  const fraction = solar.powerKW > 0 ? collected.acceptedKWh / (solar.powerKW * duration) : 0
  return {
    tank: collected.tank,
    lossKWh: loss.lossKWh,
    ambientGainKWh: loss.ambientGainKWh,
    solarKWh: collected.acceptedKWh,
    collectorEfficiency: solar.efficiency * fraction,
    heatingAllowed,
    startingC: start.upperC,
  }
}

export function canRequestPump(config: Config, plant: PlantState, context: StepContext): boolean {
  const { heatPump } = config
  return context.heatPumpAllowed !== false && heatPump.enabled && context.weather.temperatureC >= heatPump.minOutdoorC && context.weather.temperatureC <= heatPump.maxOutdoorC
    && (plant.heatPumpOn || plant.heatPumpOffSteps >= Math.ceil(heatPump.minOffMinutes / STEP_MINUTES))
}

export function pumpMustRun(config: Config, plant: PlantState): boolean {
  return plant.heatPumpOn && plant.heatPumpRunSteps < Math.ceil(config.heatPump.minOnMinutes / STEP_MINUTES)
}

export function plantStep(config: Config, plant: PlantState, context: StepContext, action: Action,
  passive = passiveStep(config, plant, context),
  pump = heatPumpThermal(config.heatPump, passive.tank.lowerC, context.weather, !plant.heatPumpOn, action.heatPumpFraction)) {
  const { weather, rate, demandL, durationHours = STEP_HOURS } = context
  const hardwareMargin = pump.uncertainty * (context.hardwareRiskWeight ?? 0)
  const plannedPumpPowerKW = pump.powerKW * (1 - hardwareMargin) * (context.effectivePumpOutputFactor ?? 1)
  const plannedPumpCOP = pump.cop * (1 - hardwareMargin * .6)
  const mustRun = pumpMustRun(config, plant)
  const usePump = passive.heatingAllowed && canRequestPump(config, plant, context) && (action.heatPump || mustRun)
  const actionLimit = action.heatLimitC !== undefined && Number.isFinite(action.heatLimitC)
    ? Math.max(0, Math.min(config.tank.maxC, action.heatLimitC)) : config.tank.maxC
  const limit = Math.min(actionLimit, context.liveHeatSetpointC ?? Infinity)
  const pumpLimit = Math.min(config.heatPump.maxWaterC, config.heatPump.profile?.specs.maxWaterC?.value ?? Infinity,
    mustRun ? context.liveHeatSetpointC ?? config.tank.maxC : limit)
  const pumped = heatLayer(config.tank, passive.tank, 'lowerC', usePump ? plannedPumpPowerKW * durationHours : 0, pumpLimit)
  const resistanceInputKW = passive.heatingAllowed && context.resistanceAllowed !== false && action.resistance
    ? VirtualElectricHeater.estimate(config.resistance) : 0
  const resistanceHeatKW = resistanceInputKW * clamp(config.resistance.thermalRetention ?? 1, 0, 1)
  const boosted = heatLayer(config.tank, pumped.tank, 'upperC', resistanceHeatKW * durationHours, limit)
  const draw = extractHotWater(config, boosted.tank, demandL)
  const heatPumpOn = pumped.acceptedKWh > 1e-8
  const resistanceOn = boosted.acceptedKWh > 1e-8
  // Safety limits can truncate an interval. Energy and run time track the accepted heat.
  const pumpHours = heatPumpOn ? pumped.acceptedKWh / plannedPumpPowerKW : 0
  const boosterHours = resistanceOn ? boosted.acceptedKWh / resistanceHeatKW : 0
  const standbyKW = config.heatPump.enabled ? config.heatPump.profile?.specs.standbyInputKW?.value ?? 0 : 0
  const heatPumpElectricityKWh = pumped.acceptedKWh / plannedPumpCOP + Math.max(0, standbyKW) * Math.max(0, durationHours - pumpHours)
  const resistanceElectricityKWh = resistanceInputKW * boosterHours
  const electricityKWh = heatPumpElectricityKWh + resistanceElectricityKWh
  const tank = applyTankTemperatures(config, draw.tank)
  const pumpRemainsOn = pumpHours >= durationHours - 1e-8
  const next: PlantState = {
    tank,
    heatPumpOn: pumpRemainsOn,
    heatPumpRunSteps: pumpRemainsOn ? plant.heatPumpRunSteps + durationHours / STEP_HOURS : 0,
    heatPumpOffSteps: heatPumpOn ? 0 : plant.heatPumpOffSteps + durationHours / STEP_HOURS,
  }
  const metrics: StepMetrics = {
    weather, electricityKWh, heatPumpElectricityKWh, resistanceElectricityKWh,
    solarKWh: passive.solarKWh, heatPumpKWh: pumped.acceptedKWh, resistanceKWh: boosted.acceptedKWh,
    lossKWh: passive.lossKWh, ambientGainKWh: passive.ambientGainKWh,
    thermalDeliveredKWh: draw.thermalDeliveredKWh, costEUR: electricityCostEUR(electricityKWh, rate),
    requestedL: demandL, deliveredL: draw.deliveredL, unmetL: draw.unmetL,
    heatPumpHours: pumpHours, resistanceHours: boosterHours, solarHours: passive.solarKWh > 1e-8 ? durationHours : 0,
    solarKW: passive.solarKWh / durationHours, heatPumpInputKW: heatPumpElectricityKWh / durationHours,
    heatPumpOutputKW: pumped.acceptedKWh / durationHours, heatPumpCOP: plannedPumpCOP, resistanceKW: resistanceElectricityKWh / durationHours,
    collectorEfficiency: passive.collectorEfficiency, demandL, availableL: 0,
    action: { heatPump: heatPumpOn, resistance: resistanceOn },
  }
  if (context.temperatureTarget) {
    metrics.temperatureService = gradeTemperature(context.temperatureTarget, passive.startingC, boosted.tank.upperC, tank.upperC, durationHours * 60)
  }
  return { next, metrics, beforeDraw: boosted.tank }
}

export function advance(config: Config, state: SimulationState, forecast: WeatherForecast, action: Action, options: AdvanceOptions = {}): SimulationState {
  const weather = weatherAt(forecast.hours, state.at)
  const day = dayKey(state.at, config.location.timeZone)
  const demandL = demandAt(config, state.at) + Math.max(0, options.extraDemandL ?? 0)
  const context = {
    at: state.at, weather, demandL, rate: intervalTariffAt(config.tariff, state.at, config.location.timeZone),
    temperatureTarget: temperatureSchedule(config, state.at, 1)[0],
  }
  const { next, metrics } = plantStep(config, state, context, action)
  metrics.availableL = usableWaterL(config, next.tank)
  return { ...next, at: state.at + STEP_MS, last: metrics, ledger: { ...state.ledger, [day]: addMetrics(state.ledger[day] ?? blankMetrics(), metrics) } }
}

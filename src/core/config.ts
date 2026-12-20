import type { Config, DayMetrics, SimulationState, TankState } from './types'
import { addTemperatureService } from './temperature'

export const STEP_MINUTES = 15
export const STEP_HOURS = STEP_MINUTES / 60
export const STEP_MS = STEP_MINUTES * 60_000
export const WATER_KWH_PER_L_K = 4.186 / 3600
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

export const defaultConfig: Config = {
  location: { name: 'Athens', latitude: 37.9838, longitude: 23.7275, timeZone: 'Europe/Athens' },
  tank: { capacityL: 200, upperFraction: 0.55, insulationWK: 2.2, mixingWK: 1.8, inletC: 16, maxC: 75, roomC: 20 },
  solar: { enabled: true, areaM2: 3, tiltDeg: 45, azimuthDeg: 180, type: 'flatPlate', eta0: 0.73, a1: 3.7, a2: 0.013, shading: 1 },
  heatPump: {
    enabled: true, nominalInputKW: 1, nominalOutputKW: 3, maxOutputKW: 3.6,
    minOutdoorC: -8, maxOutdoorC: 43, maxWaterC: 58, minOnMinutes: 30, minOffMinutes: 30,
    startupFactor: 0.85, defrostFactor: 0.82,
    copCurve: [{ liftC: 15, cop: 5.2 }, { liftC: 25, cop: 4.3 }, { liftC: 35, cop: 3.55 }, { liftC: 45, cop: 2.85 }, { liftC: 55, cop: 2.25 }, { liftC: 70, cop: 1.6 }],
  },
  resistance: { enabled: true, powerKW: 3 },
  household: {
    people: 4, showersPerPerson: 1, showerMinutes: 7, flowLPerMinute: 6, showerC: 40,
    windows: [{ id: 'evening', days: ALL_DAYS, start: '20:00', end: '22:00' }],
    guests: 0, guestsUntil: null, mode: 'home', awayUntil: null,
  },
  tariff: { baseEURPerKWh: 0.25, bands: [] },
  preference: 'balanced',
  weatherWeights: {},
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function applyTankTemperatures(config: Config, tank: TankState): TankState {
  const upperC = clamp(Number.isFinite(tank.upperC) ? tank.upperC : config.tank.inletC, 0, config.tank.maxC)
  const lowerC = clamp(Number.isFinite(tank.lowerC) ? tank.lowerC : config.tank.inletC, 0, config.tank.maxC)
  if (upperC >= lowerC) return { upperC, lowerC }
  const mixed = upperC * config.tank.upperFraction + lowerC * (1 - config.tank.upperFraction)
  return { upperC: mixed, lowerC: mixed }
}

export function createInitialState(config: Config, at: number): SimulationState {
  return {
    at: Math.floor(at / STEP_MS) * STEP_MS,
    tank: applyTankTemperatures(config, { upperC: 54.6, lowerC: 38.2 }),
    heatPumpOn: false,
    heatPumpRunSteps: 0,
    heatPumpOffSteps: Math.ceil(config.heatPump.minOffMinutes / STEP_MINUTES),
    last: null,
    ledger: {},
  }
}

export function blankMetrics(): DayMetrics {
  return {
    electricityKWh: 0, heatPumpElectricityKWh: 0, resistanceElectricityKWh: 0,
    solarKWh: 0, heatPumpKWh: 0, resistanceKWh: 0, lossKWh: 0, thermalDeliveredKWh: 0,
    costEUR: 0, requestedL: 0, deliveredL: 0, unmetL: 0,
    heatPumpHours: 0, resistanceHours: 0, solarHours: 0,
  }
}

export function addMetrics(a: DayMetrics, b: DayMetrics): DayMetrics {
  const result = blankMetrics()
  for (const key of Object.keys(result) as Exclude<keyof DayMetrics, 'temperatureService'>[]) result[key] = a[key] + b[key]
  const left = a.temperatureService
  const right = b.temperatureService
  if (left && right) {
    result.temperatureService = addTemperatureService(left, right)
  } else {
    const available = left ?? right
    if (available) result.temperatureService = { ...available }
  }
  return result
}

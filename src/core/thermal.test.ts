import { describe, expect, it } from 'vitest'
import { advance, createInitialState, defaultConfig, estimatedCOP, extractHotWater, heatLayer, idleAction, interpolateCOP, MockTemperatureSensor, pumpAction, resistanceAction, solarThermal, STEP_HOURS, STEP_MS, storedThermalKWh, transferHeat, usableWaterL, VirtualElectricHeater, VirtualEnergyMeter, VirtualHeatPump, VirtualSolarCollector } from './index'
import type { WeatherForecast, WeatherHour } from './types'

const at = Date.UTC(2026, 11, 6, 11)
const weather: WeatherHour = { at, temperatureC: 15, cloudCoverPct: 0, directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: 0, windKmh: 10, humidityPct: 55 }
const forecast: WeatherForecast = { hours: [weather], conservative: [], optimistic: [], source: 'demo', updatedAt: null, days: [], timeZone: 'Europe/Athens', sunrise: null, sunset: null, confidence: 'high', models: [] }

describe('thermal model', () => {
  it('conserves energy over solar, purchased heat, cold replacement and storage losses', () => {
    const config = structuredClone(defaultConfig)
    const start = createInitialState(config, at)
    const sunny = { ...weather, tiltedWm2: 780 }
    const result = advance(config, start, { ...forecast, hours: [sunny] }, { heatPump: true, resistance: true }, { extraDemandL: 37 })
    const metrics = result.last!
    expect(storedThermalKWh(config, result.tank)).toBeCloseTo(storedThermalKWh(config, start.tank) + metrics.solarKWh + metrics.heatPumpKWh + metrics.resistanceKWh + metrics.ambientGainKWh - metrics.lossKWh - metrics.thermalDeliveredKWh, 9)
    expect(metrics.electricityKWh).toBeCloseTo(metrics.heatPumpInputKW * STEP_HOURS + metrics.resistanceKW * STEP_HOURS, 9)
    expect(metrics.deliveredL).toBe(37)
  })

  it('uses the specific heat of water and mixes a heated lower layer by conserving energy', () => {
    const config = structuredClone(defaultConfig)
    const tank = { upperC: 40, lowerC: 39 }
    const heated = heatLayer(config.tank, tank, 'lowerC', 0.6)
    expect(heated.tank.upperC).toBeCloseTo(heated.tank.lowerC, 10)
    expect(heated.tank.upperC).toBeCloseTo(39.55 + 0.6 / (200 * 4.186 / 3600), 8)
    expect(heated.acceptedKWh).toBe(0.6)
  })

  it('caps accepted heat at the tank limit and leaves unaccepted heat out of consumption', () => {
    const config = structuredClone(defaultConfig)
    config.tank.insulationWK = 0
    config.tank.mixingWK = 0
    const start = { ...createInitialState(config, at), tank: { upperC: 74.9, lowerC: 74.9 } }
    const result = advance(config, start, forecast, resistanceAction)
    expect(result.tank.upperC).toBeCloseTo(75, 9)
    expect(result.last?.electricityKWh).toBeCloseTo(110 * 4.186 * 0.1 / 3600, 8)
    expect(result.last?.resistanceHours).toBeLessThan(STEP_HOURS)
    const full = advance(config, { ...start, tank: { upperC: 75, lowerC: 75 } }, { ...forecast, hours: [{ ...weather, tiltedWm2: 999 }] }, resistanceAction)
    expect(full.last?.solarKWh).toBe(0)
    expect(full.last?.resistanceKWh).toBe(0)
  })

  it('loses heat to cold surroundings while inter-layer mixing only redistributes heat', () => {
    const config = structuredClone(defaultConfig)
    const tank = { upperC: 60, lowerC: 33 }
    const result = transferHeat(config.tank, tank)
    expect(result.tank.upperC).toBeLessThan(tank.upperC)
    expect(result.lossKWh).toBeGreaterThan(0)
    expect(storedThermalKWh(config, tank) - storedThermalKWh(config, result.tank)).toBeCloseTo(result.lossKWh, 10)
    const mixed = transferHeat({ ...config.tank, insulationWK: 0, mixingWK: 15 }, tank)
    expect(mixed.tank.lowerC).toBeGreaterThan(tank.lowerC)
    expect(storedThermalKWh(config, mixed.tank)).toBeCloseTo(storedThermalKWh(config, tank), 10)
  })

  it('models usable shower water independently of tank size and replacement cooling', () => {
    const config = structuredClone(defaultConfig)
    const tank = { upperC: 57, lowerC: 23 }
    const available = usableWaterL(config, tank)
    expect(available).toBeGreaterThan(42)
    expect(available).toBeLessThan(200)
    expect(usableWaterL(config, { upperC: 57, lowerC: 54 })).toBeGreaterThan(available)
    const consumed = extractHotWater(config, tank, 42)
    expect(consumed.deliveredL).toBe(42)
    expect(consumed.tank.upperC).toBeLessThan(tank.upperC)
    expect(consumed.tank.lowerC).toBeLessThan(tank.lowerC)
    expect(usableWaterL(config, consumed.tank)).toBeCloseTo(available - 42, 0)
    expect(extractHotWater(config, tank, available + 30).unmetL).toBeCloseTo(30, 0)
  })

  it('uses collector-plane irradiance exactly once and has no solar gain at night', () => {
    const tank = { upperC: 51, lowerC: 33 }
    expect(solarThermal(defaultConfig.solar, tank, weather).powerKW).toBe(0)
    const sunny = { ...weather, tiltedWm2: 630 }
    const delta = 33 + 4 - 15
    const expected = 3 * (0.73 * 630 - 3.7 * delta - 0.013 * delta ** 2) / 1000
    expect(solarThermal(defaultConfig.solar, tank, sunny).powerKW).toBeCloseTo(expected)
    expect(solarThermal(defaultConfig.solar, tank, { ...sunny, cloudCoverPct: 99 }).powerKW).toBeCloseTo(expected)
  })

  it('interpolates COP, improves in warmer air and applies startup and defrost penalties', () => {
    const hp = defaultConfig.heatPump
    expect(interpolateCOP([{ liftC: 20, cop: 4 }, { liftC: 40, cop: 2 }], 30)).toBe(3)
    const warm = estimatedCOP(hp, 41, { ...weather, temperatureC: 17 })
    const cold = estimatedCOP(hp, 41, { ...weather, temperatureC: 3 })
    expect(warm).toBeGreaterThan(cold)
    expect(estimatedCOP(hp, 41, { ...weather, temperatureC: 3, humidityPct: 95 })).toBeLessThan(cold)
    expect(estimatedCOP(hp, 41, { ...weather, temperatureC: 17 }, true)).toBeLessThan(warm)
  })

  it('enforces minimum on and off times unless operating conditions force shutdown', () => {
    const config = structuredClone(defaultConfig)
    const start = createInitialState(config, at)
    const first = advance(config, start, forecast, pumpAction)
    expect(first.last?.action.heatPump).toBe(true)
    const stillOn = advance(config, first, forecast, idleAction)
    expect(stillOn.last?.action.heatPump).toBe(true)
    const stopped = advance(config, stillOn, forecast, idleAction)
    expect(stopped.last?.action.heatPump).toBe(false)
    const blocked = advance(config, stopped, forecast, pumpAction)
    expect(blocked.last?.action.heatPump).toBe(false)
    expect(advance(config, blocked, { ...forecast, hours: [{ ...weather, at: at + 4 * STEP_MS }] }, pumpAction).last?.action.heatPump).toBe(true)
    const freezing = { ...weather, at: first.at, temperatureC: config.heatPump.minOutdoorC - 1 }
    expect(advance(config, first, { ...forecast, hours: [freezing] }, pumpAction).last?.action.heatPump).toBe(false)
  })

  it('requires an off interval after the pump reaches its water limit mid-step', () => {
    const config = structuredClone(defaultConfig)
    config.tank.insulationWK = 0
    config.tank.mixingWK = 0
    const start = { ...createInitialState(config, at), tank: { upperC: 60, lowerC: 57.9 } }
    const partial = advance(config, start, forecast, pumpAction)
    expect(partial.last?.action.heatPump).toBe(true)
    expect(partial.last?.heatPumpHours).toBeLessThan(STEP_HOURS)
    expect(partial.heatPumpOn).toBe(false)
    expect(partial.heatPumpOffSteps).toBe(0)
    const cooled = { ...partial, tank: { upperC: 53, lowerC: 34 } }
    expect(advance(config, cooled, forecast, pumpAction).last?.action.heatPump).toBe(false)
  })

  it('returns simulated telemetry through adapters without exposing equipment commands', async () => {
    const state = createInitialState(defaultConfig, at)
    const pump = new VirtualHeatPump()
    const resistance = new VirtualElectricHeater()
    expect(pump).not.toHaveProperty('requestOperation')
    expect(resistance).not.toHaveProperty('requestOperation')
    expect(pump.capabilities().requestOperation).toBe(false)
    expect(VirtualHeatPump.tankTemperature(state)).toEqual({ at: state.at, quality: 'simulated', value: state.tank.lowerC })
    const sensor = new MockTemperatureSensor(() => state.tank)
    const solar = new VirtualSolarCollector()
    const energy = new VirtualEnergyMeter(() => 4)
    expect((await sensor.read(at)).quality).toBe('simulated')
    expect((await solar.read(at)).quality).toBe('simulated')
    expect((await energy.read(at)).value?.consumptionKWh).toBe(4)
  })
})

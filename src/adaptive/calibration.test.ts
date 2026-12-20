import { describe, expect, it } from 'vitest'
import { createInitialState, defaultConfig, STEP_MS } from '../core/config'
import { calculatePlan } from '../core/optimization'
import { heatLayer, heatPumpThermal, solarThermal, transferHeat } from '../core/physics'
import { advance, idleAction, pumpAction } from '../core/simulation'
import type { Config, WeatherForecast, WeatherHour } from '../core/types'
import { applyCalibration, calibrateReplay, calibrationSummary, clearCalibration, createCalibration, parseObservationFile } from './index'
import type { Observation } from './index'

const startAt = Date.UTC(2026, 11, 1)
const HOUR_MS = 3_600_000
const start = { upperC: 52, lowerC: 39 }

function steadyWeather(from: number): WeatherForecast {
  const hours: WeatherHour[] = Array.from({ length: 49 }, (_, index) => ({
    at: from + index * HOUR_MS, temperatureC: 11, humidityPct: 60, cloudCoverPct: 100, windKmh: 0,
    directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: 0,
  }))
  return {
    hours, optimistic: [], conservative: [], days: [], sunrise: null, sunset: null, models: [], timeZone: 'Europe/Athens',
    source: 'demo', confidence: 'high', updatedAt: null, disagreement: { temperatureC: 0, tiltedWm2: 0 },
  }
}

function passiveSamples(config: Config, factor: number): Observation[] {
  const hours = .75
  const observed = transferHeat({ ...config.tank, insulationWK: config.tank.insulationWK * factor }, start, hours).tank
  return Array.from({ length: 14 }, (_, index) => {
    const from = startAt + index * 6 * HOUR_MS
    return {
      startAt: from, endAt: from + hours * HOUR_MS,
      upperStartC: start.upperC, lowerStartC: start.lowerC, upperEndC: observed.upperC, lowerEndC: observed.lowerC,
      outdoorC: 6, roomC: config.tank.roomC, tiltedWm2: 0, drawL: 0, heatPumpMinutes: 0, resistanceMinutes: 0,
    }
  })
}

describe('adaptation and observation provenance', () => {
  it('learns different solar deliveries in weak and strong light, and keeps normal physics outside the observed range', () => {
    const config = structuredClone(defaultConfig)
    const weather = (tiltedWm2: number, temperatureC = 24) => ({ ...steadyWeather(startAt).hours[0], temperatureC, tiltedWm2 })
    const tank = { upperC: 37, lowerC: 35 }
    const dim = weather(320)
    const bright = weather(820)
    const hours = .5
    const samples = Array.from({ length: 60 }, (_, index): Observation => {
      const conditions = index % 2 ? bright : dim
      const from = startAt + index * 2 * HOUR_MS
      const passive = transferHeat(config.tank, tank, hours).tank
      const expected = solarThermal(config.solar, passive, conditions).powerKW * hours
      const observed = heatLayer(config.tank, passive, 'lowerC', expected * (index % 2 ? 1.18 : .48)).tank
      return {
        startAt: from, endAt: from + hours * HOUR_MS, outdoorC: conditions.temperatureC, tiltedWm2: conditions.tiltedWm2,
        upperStartC: tank.upperC, lowerStartC: tank.lowerC, upperEndC: observed.upperC, lowerEndC: observed.lowerC,
        heatPumpMinutes: 0, resistanceMinutes: 0, drawL: 0,
      }
    })
    const initial = createCalibration(config)
    const early = calibrateReplay(config, initial, samples.slice(0, 7), 'measured')
    expect(applyCalibration(config, early)).toBe(config)
    const mixed = samples.slice(7, 12).map((sample, index) => ({
      ...sample, drawL: index === 0 ? 20 : 0, resistanceMinutes: index === 1 ? 5 : 0,
      heatPumpMinutes: index >= 2 ? 15 : 0,
    }))
    const learned = calibrateReplay(config, early, [...mixed, ...samples.slice(12)], 'measured')
    const effective = applyCalibration(config, learned)
    const ratio = (conditions: WeatherHour) => solarThermal(effective.solar, tank, conditions).powerKW
      / solarThermal(config.solar, tank, conditions).powerKW
    expect(calibrationSummary(learned).parameters).toContainEqual(expect.objectContaining({ id: 'solarWeather', active: true, samples: 55 }))
    expect(ratio(dim)).toBeLessThan(.7)
    expect(ratio(bright)).toBeGreaterThan(1.05)
    expect(ratio(weather(1150))).toBe(1)
    expect(solarThermal(effective.solar, tank, weather(0)).powerKW).toBe(0)
    expect(applyCalibration(config, calibrateReplay(config, initial, samples, 'simulated'))).toBe(config)
    expect(applyCalibration(config, calibrateReplay(config, clearCalibration(learned), samples, 'measured'))).toBe(config)
  })

  it('uses a sustained single-sensor solar warm-up as a conservative correction', () => {
    const config = structuredClone(defaultConfig)
    const hours = .5
    const sunny = { ...steadyWeather(startAt).hours[0], tiltedWm2: 750, temperatureC: 25 }
    const samples = Array.from({ length: 4 }, (_, day) => Array.from({ length: 5 }, (_, slot): Observation => {
      const from = startAt + (24 * day + slot * hours) * HOUR_MS
      const upperStartC = 32 + slot * .9
      return {
        startAt: from, endAt: from + hours * HOUR_MS, upperStartC, upperEndC: upperStartC + .9,
        outdoorC: sunny.temperatureC, tiltedWm2: sunny.tiltedWm2, drawL: 0, heatPumpMinutes: 0, resistanceMinutes: 0,
      }
    })).flat()
    const learned = calibrateReplay(config, createCalibration(config), samples, 'imported')
    expect(calibrationSummary(learned).parameters).toContainEqual(expect.objectContaining({ id: 'solarSensor', active: true, samples: 16 }))
    const tank = { upperC: 34, lowerC: 34 }
    const effective = applyCalibration(config, learned)
    expect(solarThermal(effective.solar, tank, sunny).powerKW).toBeLessThan(solarThermal(config.solar, tank, sunny).powerKW * .8)
  })

  it('improves the loss estimate in prequential replay without applying simulation learning to an installation', () => {
    const samples = passiveSamples(defaultConfig, 1.4)
    const initial = createCalibration(defaultConfig, 'model-Q')
    const simulation = calibrateReplay(defaultConfig, initial, samples, 'simulated')
    const simulationSummary = calibrationSummary(simulation)
    expect(simulationSummary.source).toBe('simulated')
    expect(simulationSummary.eligible).toBe(false)
    expect(simulationSummary.adaptiveMaeC).toBeLessThan(simulationSummary.baselineMaeC!)
    expect(applyCalibration(defaultConfig, simulation)).toBe(defaultConfig)
    const imported = calibrateReplay(defaultConfig, simulation, samples, 'imported')
    expect(calibrationSummary(imported).source).toBe('imported')
    expect(calibrationSummary(imported).eligible).toBe(true)
    expect(imported.streams.simulated?.accepted).toBe(samples.length)
    expect(applyCalibration(defaultConfig, imported).tank.insulationWK).toBeGreaterThan(defaultConfig.tank.insulationWK * 1.25)
    expect(applyCalibration(defaultConfig, imported).tank.insulationWK).toBeLessThan(defaultConfig.tank.insulationWK * 1.4)
    expect(applyCalibration({ ...defaultConfig, tank: { ...defaultConfig.tank, capacityL: 350 } }, imported).tank.insulationWK).toBe(defaultConfig.tank.insulationWK)
  })

  it('requires a spread of valid intervals and ignores repeats or overlapping observations', () => {
    const samples = passiveSamples(defaultConfig, 1.3)
    const early = calibrateReplay(defaultConfig, createCalibration(defaultConfig), samples.slice(0, 4), 'imported')
    expect(calibrationSummary(early)).toMatchObject({ accepted: 4, confidence: 'calibrating', eligible: false })
    const overlap = {
      ...samples[3], startAt: samples[3].startAt + 5 * 60_000, endAt: samples[3].endAt + 5 * 60_000,
    }
    const updated = calibrateReplay(defaultConfig, early, [...samples.slice(0, 4), overlap, ...samples.slice(4)], 'imported')
    expect(calibrationSummary(updated)).toMatchObject({ accepted: 14, rejected: 1, eligible: true })
  })

  it('learns heat-pump output independently of electrical COP and preserves rated limits', () => {
    const config = structuredClone(defaultConfig)
    const samples = passiveSamples(config, 1).map((sample, index) => {
      const outdoorC = index % 2 === 0 ? 8 : 20
      const hours = .25
      const weather: WeatherHour = {
        at: sample.startAt, temperatureC: outdoorC, cloudCoverPct: 0, directWm2: 0, diffuseWm2: 0,
        shortwaveWm2: 0, tiltedWm2: 0, windKmh: 0, humidityPct: 60,
      }
      const cooled = transferHeat(config.tank, start, hours).tank
      const pump = heatPumpThermal(config.heatPump, cooled.lowerC, weather)
      const delivered = pump.powerKW * hours * .74
      const observed = heatLayer(config.tank, cooled, 'lowerC', delivered).tank
      return {
        ...sample, endAt: sample.startAt + hours * HOUR_MS, outdoorC, humidityPct: 60,
        upperEndC: observed.upperC, lowerEndC: observed.lowerC,
        heatPumpMinutes: 15, heatPumpElectricityKWh: delivered / (pump.cop * .8),
      }
    })
    const observed = calibrateReplay(config, createCalibration(config), samples, 'measured')
    const effective = applyCalibration(config, observed).heatPump
    expect(calibrationSummary(observed).source).toBe('measured')
    expect(effective.calibration?.outputMultiplier).toBeLessThan(.88)
    expect(effective.calibration?.copMultiplier).toBeLessThan(.9)
    expect(effective.maxWaterC).toBe(config.heatPump.maxWaterC)
    expect(effective.maxOutputKW).toBe(config.heatPump.maxOutputKW)
    expect(effective.minOffMinutes).toBe(config.heatPump.minOffMinutes)
  })

  it('uses a verified first-day run to plan for the next day and falls back outside the observed conditions', () => {
    const config = structuredClone(defaultConfig)
    config.solar.enabled = false
    config.tank.capacityL = 350
    config.household.people = 0
    config.household.windows[0].targetC = 52
    const actual: Config = { ...config, heatPump: {
      ...config.heatPump, calibration: { outputMultiplier: .72, copMultiplier: .75 },
    } }
    const forecast = steadyWeather(startAt)
    let state = { ...createInitialState(config, startAt), tank: { upperC: 31, lowerC: 28 } }
    const samples: Observation[] = []
    for (let index = 0; index < 96; index += 1) {
      const before = state
      state = advance(actual, before, forecast, index < 15 ? pumpAction : idleAction)
      const metrics = state.last!
      samples.push({
        startAt: before.at, endAt: state.at, upperStartC: before.tank.upperC, lowerStartC: before.tank.lowerC,
        upperEndC: state.tank.upperC, lowerEndC: state.tank.lowerC, outdoorC: 11, humidityPct: 60, tiltedWm2: 0,
        drawL: metrics.requestedL, heatPumpMinutes: metrics.heatPumpHours * 60, resistanceMinutes: 0,
        heatPumpStarts: !before.heatPumpOn && metrics.action.heatPump, heatPumpElectricityKWh: metrics.heatPumpElectricityKWh,
      })
    }
    const initial = createCalibration(config)
    const partial = calibrateReplay(config, initial, samples.slice(0, -1), 'imported')
    expect(applyCalibration(config, partial)).toBe(config)
    const sparse = calibrateReplay(config, initial, [...samples.slice(0, 15), samples.at(-1)!], 'imported')
    expect(applyCalibration(config, sparse)).toBe(config)
    const simulated = calibrateReplay(config, initial, samples, 'simulated')
    expect(applyCalibration(config, simulated)).toBe(config)
    const trained = calibrateReplay(config, partial, samples.slice(-1), 'imported')
    const effective = applyCalibration(config, trained)
    expect(calibrationSummary(trained).parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'output', firstDay: true }),
      expect.objectContaining({ id: 'cop', firstDay: true }),
    ]))
    expect(calibrationSummary(trained).loggedHours).toBe(24)

    const nextDay = { ...createInitialState(config, startAt + 36 * HOUR_MS), tank: { upperC: 38, lowerC: 34 } }
    const deadline = nextDay.at + 6 * HOUR_MS
    const replayUntilDeadline = (model: Config) => {
      const plan = calculatePlan(model, nextDay, forecast, { horizonHours: 9, alternatives: false })
      let plant = nextDay
      for (const step of plan.steps) {
        if (step.at >= deadline) break
        plant = advance(actual, plant, forecast, step.action)
      }
      expect(plant.at).toBe(deadline)
      return { simulated: plant.tank.upperC, planned: plan.temperature?.predictedAtStartC, firstActionAt: plan.firstActionAt }
    }
    const baseline = replayUntilDeadline(config)
    const adapted = replayUntilDeadline(effective)
    expect(adapted.firstActionAt!).toBeLessThan(baseline.firstActionAt!)
    expect(Math.abs(adapted.simulated - adapted.planned!)).toBeLessThan(Math.abs(baseline.simulated - baseline.planned!) * .5)
    const unobserved = { ...forecast.hours[0], temperatureC: -2, humidityPct: 95 }
    expect(heatPumpThermal(effective.heatPump, 35, unobserved)).toEqual(heatPumpThermal(config.heatPump, 35, unobserved))
    expect(state.at - startAt).toBe(STEP_MS * samples.length)

    const singleSensor = samples.map(({ lowerStartC, lowerEndC, ...sample }) => sample)
    const singleSensorFit = calibrateReplay(config, initial, singleSensor, 'imported')
    const singleSensorSummary = calibrationSummary(singleSensorFit)
    expect(singleSensorSummary.parameters.filter(({ active }) => active)).toEqual([
      expect.objectContaining({ id: 'sensorRecovery', firstDay: true }),
    ])
    const singleSensorModel = applyCalibration(config, singleSensorFit)
    expect(singleSensorModel.heatPump.calibration).toMatchObject({ copMultiplier: 1, outputRange: { minOutdoorC: 11, maxOutdoorC: 11 } })
    const sensorOnly = replayUntilDeadline(singleSensorModel)
    expect(Math.abs(sensorOnly.simulated - sensorOnly.planned!)).toBeLessThan(Math.abs(baseline.simulated - baseline.planned!) * .75)
  })

  it('validates import timestamps, missing initial measurements and source-independent JSON', () => {
    const [sample] = passiveSamples(defaultConfig, 1.3)
    const text = JSON.stringify([{ ...sample, startAt: '2026-12-01T02:00:00+02:00', source: 'measured' }])
    expect(parseObservationFile(text)[0]).toMatchObject({ startAt })
    expect(parseObservationFile(text)[0]).not.toHaveProperty('source')
    expect(parseObservationFile(JSON.stringify([{ ...sample, lowerStartC: '', lowerEndC: '' }]))[0].lowerStartC).toBeUndefined()
    expect(() => parseObservationFile(JSON.stringify([{ ...sample, lowerStartC: '' }]))).toThrow(/both lower tank readings/i)
    expect(() => parseObservationFile(JSON.stringify([{ ...sample, upperStartC: null }]))).toThrow(/row 1/i)
    expect(() => parseObservationFile(JSON.stringify([{ ...sample, startAt: '2026-12-01T02:00:00' }]))).toThrow(/offset/i)
    expect(() => parseObservationFile(JSON.stringify([sample, sample]))).toThrow(/overlap/i)
    const headers = 'startAt,endAt,upperStartC,lowerStartC,upperEndC,lowerEndC,outdoorC,tiltedWm2,drawL,heatPumpMinutes,resistanceMinutes'
    const row = `${sample.startAt},${sample.endAt},52,39,51.7,38.8,6,0,0,0,0`
    expect(parseObservationFile(`${headers}\n${row}`)[0].upperEndC).toBe(51.7)
  })

  it('does not fit source-specific behavior from concurrent heaters and unknown nighttime defrost', () => {
    const samples = passiveSamples(defaultConfig, 1.3).map((sample, index) => ({
      ...sample, outdoorC: 1, heatPumpMinutes: 15, resistanceMinutes: index % 2 ? 10 : 0,
    }))
    const observed = calibrateReplay(defaultConfig, createCalibration(defaultConfig), samples, 'imported')
    expect(calibrationSummary(observed)).toMatchObject({ accepted: 0, rejected: samples.length, eligible: false })
  })
})

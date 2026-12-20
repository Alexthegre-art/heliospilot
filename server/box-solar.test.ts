import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_DAYS, createInitialState, defaultConfig } from '../src/core/config'
import type { Plan, WeatherForecast, WeatherHour } from '../src/core/types'
import { improvesService, planBoxHeating } from './box-heat-plan'
import { estimateLiveSolar, solarObservation, solarResponse } from './box-solar'
import { calculatePlan } from '../src/core/optimization'
import { createBoxPumpLearning, pumpObservation, summarizePumpLearning } from './box-pump-learning'

const start = Date.UTC(2026, 11, 7, 11)
const weather: WeatherHour = { at: start, temperatureC: 15, tiltedWm2: 620, cloudCoverPct: 20,
  directWm2: 400, diffuseWm2: 100, shortwaveWm2: 500, windKmh: 5, humidityPct: 60 }

describe('box solar learning from one tank sensor', () => {
  it('uses the recent tank trend while auxiliary heating is off and falls back when it starts', () => {
    const now = start + 75 * 60_000
    const hours = [weather, { ...weather, at: start + 3_600_000 }]
    const rows = Array.from({ length: 76 }, (_, i) => ({ at: start + i * 60_000, tankC: 40 + Math.floor(i / 16), idle: true }))
    const estimate = estimateLiveSolar(defaultConfig, hours, rows, now, start, 1)
    expect(estimate.estimateSource).toBe('tank-assisted')
    expect(estimate.estimatedKW).toBeGreaterThan(0)
    expect(estimate.dayStoredHeat?.kWh).toBeCloseTo(.93)
    const mixed = rows.map((row, i) => i === 75 ? { ...row, idle: false } : row)
    expect(estimateLiveSolar(defaultConfig, hours, mixed, now, start, 1)).toEqual({ estimatedKW: 1, estimateSource: 'forecast' })
  })
  it('accepts a measured warm-up only when both heaters report off throughout', () => {
    const readings = Array.from({ length: 60 }, (_, minute) => ({
      at: start + minute * 60_000, tankC: 30 + Math.floor(minute / 15), idle: true,
    }))
    expect(solarObservation(defaultConfig, start, readings, weather)?.radiation).toBe(620)
    const mixed = readings.map((row, i) => i === 28 ? { ...row, idle: false } : row)
    expect(solarObservation(defaultConfig, start, mixed, weather)).toBeUndefined()
    expect(solarObservation(defaultConfig, start, readings.filter((_, i) => i < 10 || i > 20), weather)).toBeUndefined()
    expect(solarObservation(defaultConfig, start, readings, { ...weather, tiltedWm2: 0 })).toBeUndefined()
  })

  it('can learn from flat solar-only readings when modeled warming should be detectable', () => {
    const readings = Array.from({ length: 60 }, (_, minute) => ({ at: start + minute * 60_000, tankC: 30, idle: true }))
    const sunny = solarObservation(defaultConfig, start, readings, weather)
    expect(sunny).toMatchObject({ riseC: 0 })
    expect(sunny!.ratio).toBeLessThan(1)
    expect(solarObservation(defaultConfig, start, readings, { ...weather, tiltedWm2: 125 })).toBeUndefined()
  })

  it('waits for multiple days and fits only observed radiation ranges', () => {
    const points = Array.from({ length: 12 }, (_, i) => ({ at: start + Math.floor(i / 4) * 86_400_000 + i * 3600000,
      radiation: 500, ratio: .7 }))
    expect(solarResponse([])).toEqual([])
    expect(solarResponse(points.slice(0, 1))[0]).toMatchObject({ calibrated: false, factor: .99 })
    expect(solarResponse(points.slice(0, 7))[0].calibrated).toBe(false)
    const [calibrated] = solarResponse(points)
    expect(calibrated.irradiance).toBe(475)
    expect(calibrated.factor).toBeCloseTo(.88)
    expect(calibrated.calibrated).toBe(true)
  })
})

it('chooses resistance only if it improves hot-water service', () => {
  const plan = (expected: number, adverse: number) => ({ temperature: {
    service: { checkpoints: 9, compliantCheckpoints: expected, belowDegreeHours: 9 - expected, aboveDegreeHours: 0 },
    conservativeService: { checkpoints: 9, compliantCheckpoints: adverse, belowDegreeHours: 9 - adverse, aboveDegreeHours: 0 },
  } }) as Plan
  expect(improvesService(plan(9, 0), plan(9, 7))).toBe(false)
  expect(improvesService(plan(9, 9), plan(9, 7))).toBe(true)
  expect(improvesService(plan(9, 9), plan(9, 9))).toBe(false)
  const primary = plan(9, 7)
  primary.temperature!.service.belowDegreeHours = .08
  expect(improvesService(plan(9, 6), primary)).toBe(false)
  expect(improvesService(plan(9, 7), primary)).toBe(false)
})

it('plans actual resistance actions when there is no sun and DHW cannot run before the target', () => {
  const at = Date.UTC(2026, 11, 7, 3, 30)
  const config = { ...defaultConfig, household: { ...defaultConfig.household,
    windows: [{ id: 'early', days: ALL_DAYS, start: '07:30', end: '08:00', targetC: 55 }],
  } }
  const state = { ...createInitialState(config, at), tank: { upperC: 47, lowerC: 47 } }
  const hours = Array.from({ length: 5 }, (_, i) => ({ ...weather, at: at + i * 3_600_000, tiltedWm2: 0 }))
  const forecast: WeatherForecast = { hours, conservative: [], optimistic: [], confidence: 'high', source: 'demo',
    timeZone: config.location.timeZone, updatedAt: null, sunrise: null, sunset: null, days: [], models: [],
  }
  const { plan, strategy } = planBoxHeating(config, state, forecast, { horizonHours: 3, heatPumpAllowedAt: () => false, alternatives: false })
  expect(strategy).toBe('resistance-improves')
  expect(plan.steps.some(step => step.metrics.action.resistance && step.at < plan.temperature!.startAt)).toBe(true)
  expect(plan.steps.some(step => step.metrics.action.heatPump)).toBe(false)
  expect(plan.solarKWh).toBe(0)
})

it('cannot spend a full quarter-hour of heating after a tank reading at 19:58', () => {
  const at = Date.UTC(2026, 11, 8, 17, 58)
  const config = { ...defaultConfig, household: { ...defaultConfig.household, people: 0,
    windows: [{ id: 'evening', days: ALL_DAYS, start: '20:00', end: '22:00', targetC: 55 }],
  } }
  const state = { ...createInitialState(config, at), tank: { upperC: 50, lowerC: 50 } }
  const hours = Array.from({ length: 5 }, (_, i) => ({ ...weather, at: Date.UTC(2026, 11, 8, 17 + i), tiltedWm2: 0 }))
  const forecast: WeatherForecast = { hours, conservative: [], optimistic: [], confidence: 'high', source: 'demo',
    timeZone: config.location.timeZone, updatedAt: null, sunrise: null, sunset: null, days: [], models: [],
  }
  const plan = calculatePlan(config, state, forecast, { horizonHours: 3, alternatives: false, firstStepAt: at,
    firstTemperatureWindowOnly: true, maintenanceBandC: 2, liveHeatSetpointC: 55,
  })
  expect(plan.steps[0].at).toBe(at)
  expect(plan.steps[0].metrics.heatPumpHours).toBeLessThanOrEqual(2 / 60)
  expect(plan.steps[0].metrics.resistanceHours).toBeLessThanOrEqual(2 / 60)
  expect(plan.temperature?.predictedAtStartC).toBeLessThan(54.5)
  expect(plan.temperature?.endAt).toBe(Date.UTC(2026, 11, 8, 20))
})

it('learns useful nighttime warming and excludes intervals contaminated by resistance or a draw', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ at: start + i * 60_000, relay: { enabled: false },
    heatPump: { tankC: 40 + Math.floor(i / 10), targetC: 55, dhwEnabled: true },
  }))
  const dark = [{ ...weather, tiltedWm2: 0 }]
  expect(pumpObservation(defaultConfig, rows, dark)?.risePerHour).toBeCloseTo(120 / 29)
  expect(pumpObservation(defaultConfig, rows, [weather])).toBeUndefined()
  expect(pumpObservation(defaultConfig, rows.map((row, i) => i === 15 ? { ...row, relay: { enabled: true } } : row), dark)).toBeUndefined()
  expect(pumpObservation(defaultConfig, rows.map((row, i) => i === 15
    ? { ...row, heatPump: { ...row.heatPump, tankC: 38 } } : row), dark)).toBeUndefined()
})

it('learns a logged pump cycle that spans both a half-hour and an hour boundary only once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'heliopilot-pump-'))
  try {
    const now = start + 75 * 60_000
    const rows = Array.from({ length: 28 }, (_, i) => ({
      at: start + (48 + i) * 60_000, relay: { enabled: false },
      heatPump: { tankC: 40 + Math.floor(i / 12), targetC: 55, dhwEnabled: i < 27 },
    }))
    const telemetry = join(directory, 'telemetry')
    await mkdir(telemetry)
    await writeFile(join(telemetry, '2026-12-07.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'))
    const dark = [{ ...weather, tiltedWm2: 0 }, { ...weather, at: start + 3_600_000, tiltedWm2: 0 }]
    expect(pumpObservation(defaultConfig, rows.slice(0, -1), dark.slice(0, 1))).toBeUndefined()
    expect(pumpObservation(defaultConfig, rows.slice(0, -1), [dark[0], { ...dark[1], tiltedWm2: 250 }])).toBeUndefined()
    const initial = await createBoxPumpLearning(directory)(defaultConfig, dark, now)
    expect(initial).toMatchObject({ samples: 1, samplesToday: 1, lastObservationAt: rows[0].at })
    expect(await createBoxPumpLearning(directory)(defaultConfig, dark, now + 30 * 60_000)).toEqual(initial)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('checks pump learning on newer data and retains the original factor if accuracy worsens', () => {
  const yesterday = Array.from({ length: 6 }, (_, index) => ({ at: start + index * 3_600_000, factor: .88, risePerHour: 4.4 }))
  const now = start + 86_400_000 + 3 * 3_600_000
  const today = [{ at: now - 7_200_000, factor: .65, risePerHour: 3.25 }, { at: now - 3_600_000, factor: .66, risePerHour: 3.3 }]
  const result = summarizePumpLearning([...yesterday, ...today], now, 'UTC')
  expect(result).toMatchObject({ factor: .65, samplesToday: 2, validation: { samples: 2 } })
  expect(result.validation!.learnedErrorCPerHour).toBeGreaterThan(result.validation!.baselineErrorCPerHour)
})

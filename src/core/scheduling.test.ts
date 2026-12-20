import { describe, expect, it } from 'vitest'
import { advance, ALL_DAYS, applyPreset, blankMetrics, calculatePlan, costSavingsEUR, createInitialState, defaultConfig, demandSchedule, endOfDay, intervalTariffAt, localTimeOnDay, presetDemandL, revisedPresetForecast, runComparison, savingsKWh, savingsPercent, startOfDay, STEP_MS, tariffAt, temperatureCompliancePercent, temperatureSchedule, weatherAt } from './index'
import type { Config, WeatherForecast, WeatherHour } from './types'
import { dhwHours } from '../../server/dhw-hours'

const at = Date.UTC(2026, 11, 6, 6)

function forecastFrom(config: Config, start: number, conditions: (hour: number) => Partial<WeatherHour>): WeatherForecast {
  const first = startOfDay(start, config.location.timeZone)
  const hours: WeatherHour[] = Array.from({ length: 170 }, (_, index) => ({
    at: first + index * 3_600_000, temperatureC: 12, cloudCoverPct: 15,
    directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: 0,
    windKmh: 6, humidityPct: 50, ...conditions(index % 24),
  }))
  return { hours, conservative: [], optimistic: [], source: 'demo', updatedAt: null, days: [], timeZone: config.location.timeZone, sunrise: null, sunset: null, confidence: 'high', models: [] }
}

describe('local-time demand and tariffs', () => {
  it('keeps the heat pump off in local DHW quiet hours even when the tank is cold', () => {
    const config = structuredClone(defaultConfig)
    config.solar.enabled = false
    config.resistance.enabled = false
    config.household.windows = [{ id: 'morning', days: ALL_DAYS, start: '08:30', end: '10:00', targetC: 55 }]
    const start = localTimeOnDay(at, config.location.timeZone, '07:00')
    const allowed = dhwHours({}).allows
    const state = { ...createInitialState(config, start), tank: { upperC: 30, lowerC: 29 } }
    const plan = calculatePlan(config, state, forecastFrom(config, start, () => ({})), { horizonHours: 5, heatPumpAllowedAt: allowed })
    expect(plan.steps.some(step => !allowed(step.at) && step.metrics.action.heatPump)).toBe(false)
    expect(plan.steps.some(step => allowed(step.at) && step.metrics.action.heatPump)).toBe(true)
    expect(allowed(localTimeOnDay(at, config.location.timeZone, '00:00'))).toBe(false)
    expect(allowed(localTimeOnDay(at, config.location.timeZone, '08:00'))).toBe(true)
  })
  it('keeps elapsed time and total demand correct through both Athens DST transitions', () => {
    const config = structuredClone(defaultConfig)
    config.household.windows = [{ id: 'transition', days: ALL_DAYS, start: '03:00', end: '04:00' }]
    const spring = Date.UTC(2026, 2, 29, 10)
    const autumn = Date.UTC(2026, 9, 25, 10)
    for (const [day, duration] of [[spring, 23], [autumn, 25]]) {
      const start = startOfDay(day, config.location.timeZone)
      const stop = endOfDay(day, config.location.timeZone)
      const schedule = demandSchedule(config, start, (stop - start) / STEP_MS)
      expect(schedule).toHaveLength(duration * 4)
      expect(schedule.reduce((sum, volume) => sum + volume, 0)).toBe(168)
      expect(schedule.filter((volume) => volume > 0)).toHaveLength(duration === 23 ? 1 : 8)
    }
  })

  it('attributes wrapping windows to their start weekday across local midnight', () => {
    const config = structuredClone(defaultConfig)
    config.household.windows = [{ id: 'saturday', days: [6], start: '23:30', end: '00:30' }]
    config.tariff.bands = [{ id: 'short', days: [6], start: '23:30', end: '00:30', rateEURPerKWh: 0.05 }]
    const saturday = localTimeOnDay(at - 86_400_000, config.location.timeZone, '23:30')
    expect(demandSchedule(config, saturday, 5)).toEqual([42, 42, 42, 42, 0])
    const prices = Array.from({ length: 5 }, (_, i) => tariffAt(config.tariff, saturday + i * STEP_MS, config.location.timeZone))
    expect(prices).toEqual([0.05, 0.05, 0.05, 0.05, 0.25])
  })

  it('prorates demand and tariffs when settings use times between interval boundaries', () => {
    const config = structuredClone(defaultConfig)
    config.household.windows = [{ id: 'precise', days: ALL_DAYS, start: '20:05', end: '20:30' }]
    config.tariff.bands = [{ id: 'precise', days: ALL_DAYS, start: '20:05', end: '20:30', rateEURPerKWh: 0.1 }]
    const first = localTimeOnDay(at, config.location.timeZone, '20:00')
    const volumes = demandSchedule(config, first, 3)
    expect(volumes[0]).toBeCloseTo(168 * 10 / 25)
    expect(volumes[1]).toBeCloseTo(168 * 15 / 25)
    expect(volumes[2]).toBe(0)
    expect(intervalTariffAt(config.tariff, first, config.location.timeZone)).toBeCloseTo(0.15)
    expect(intervalTariffAt(config.tariff, first + STEP_MS, config.location.timeZone)).toBeCloseTo(0.1)
  })

  it('falls back to conservative neutral weather when data is missing', () => {
    expect(weatherAt([], at).tiltedWm2).toBe(0)
    const forecast = forecastFrom(defaultConfig, at, () => ({ tiltedWm2: 400 }))
    const firstHour = forecast.hours[0].at
    expect(weatherAt(forecast.hours, firstHour + 3 * STEP_MS).tiltedWm2).toBe(400)
    expect(weatherAt(forecast.hours.slice(0, 1), firstHour + 4 * STEP_MS).tiltedWm2).toBe(0)
  })
})

describe('predictive controller', () => {
  it('leaves purchased heat off when passive solar can satisfy the schedule', () => {
    const config = structuredClone(defaultConfig)
    config.household.people = 2
    const state = createInitialState(config, at)
    const weather = forecastFrom(config, at, (hour) => ({ temperatureC: 21, tiltedWm2: hour >= 10 && hour < 17 ? 950 : 0 }))
    const plan = calculatePlan(config, state, weather)
    expect(plan.feasible).toBe(true)
    expect(plan.electricityKWh).toBe(0)
    expect(plan.solarKWh).toBeGreaterThan(1)
    expect(plan.alternatives).toHaveLength(3)
  })

  it('recalculates after solar deterioration and unexpected hot water use', () => {
    const config = structuredClone(defaultConfig)
    config.household.people = 3
    const state = { ...createInitialState(config, at), tank: { upperC: 42, lowerC: 26 } }
    const clear = forecastFrom(config, at, (hour) => ({ temperatureC: 20, tiltedWm2: hour >= 9 && hour < 17 ? 950 : 0 }))
    const clouds = forecastFrom(config, at, () => ({ temperatureC: 8 }))
    const before = calculatePlan(config, state, clear, { horizonHours: 24, alternatives: false })
    const after = calculatePlan(config, state, clouds, { horizonHours: 24, alternatives: false })
    expect(before.electricityKWh).toBe(0)
    expect(after.electricityKWh).toBeGreaterThan(0.5)
    const draw = advance(config, state, clouds, after.steps[0].action, { extraDemandL: 65 })
    const recovery = calculatePlan(config, draw, clouds, { horizonHours: 24, urgentL: 60, alternatives: false })
    expect(recovery.readyAt).not.toBeNull()
    expect(recovery.reason).toBe('urgent')
    expect(recovery.steps.some((step) => step.metrics.action.heatPump || step.metrics.action.resistance)).toBe(true)
  })

  it('recognizes physically impossible demand and exposes the deficit', () => {
    const config = structuredClone(defaultConfig)
    config.solar.enabled = false
    config.resistance.enabled = false
    config.heatPump.enabled = false
    const state = { ...createInitialState(config, at), tank: { upperC: 28, lowerC: 17 } }
    const plan = calculatePlan(config, state, forecastFrom(config, at, () => ({})), { horizonHours: 24, urgentL: 60 })
    expect(plan.feasible).toBe(false)
    expect(plan.reason).toBe('shortfall')
    expect(plan.readyAt).toBeNull()
    expect(plan.shortfallL).toBeGreaterThan(168)
    expect(plan.electricityKWh).toBe(0)
  })

  it('accounts for tariffs using consumption in the interval it is planned', () => {
    const config = structuredClone(defaultConfig)
    config.preference = 'cost'
    config.solar.enabled = false
    config.tariff.bands = [{ id: 'discount', days: ALL_DAYS, start: '13:00', end: '16:00', rateEURPerKWh: 0.04 }]
    const state = { ...createInitialState(config, at), tank: { upperC: 45, lowerC: 31 } }
    const plan = calculatePlan(config, state, forecastFrom(config, at, () => ({})), { horizonHours: 24 })
    expect(plan.feasible).toBe(true)
    const purchased = plan.steps.filter((step) => step.metrics.electricityKWh > 0)
    expect(purchased.some((step) => step.rateEURPerKWh === 0.04)).toBe(true)
    expect(plan.costEUR).toBeCloseTo(purchased.reduce((sum, step) => sum + step.rateEURPerKWh * step.metrics.electricityKWh, 0), 10)
  })

  it('switches from a warm afternoon to later heating as storage losses increase', () => {
    const config = structuredClone(defaultConfig)
    config.solar.enabled = false
    config.resistance.enabled = false
    config.heatPump.nominalOutputKW = 4
    config.heatPump.maxOutputKW = 5
    config.heatPump.nominalInputKW = 1.8
    config.tank.mixingWK = 0
    config.tank.insulationWK = 0.1
    const state = { ...createInitialState(config, at), tank: { upperC: 52, lowerC: 36 } }
    const weather = forecastFrom(config, at, (hour) => ({ temperatureC: hour >= 12 && hour < 16 ? 25 : 11 }))
    const efficient = calculatePlan(config, state, weather, { horizonHours: 24 })
    const leaky = calculatePlan({ ...config, tank: { ...config.tank, insulationWK: 22 } }, state, weather, { horizonHours: 24 })
    const afternoon = localTimeOnDay(at, config.location.timeZone, '16:00')
    const daytimeHeat = (plan: typeof efficient) => plan.steps.filter((step) => step.at < afternoon).reduce((sum, step) => sum + step.metrics.heatPumpKWh, 0)
    expect(efficient.feasible).toBe(true)
    expect(leaky.feasible).toBe(true)
    expect(daytimeHeat(efficient)).toBeGreaterThan(0.5)
    expect(daytimeHeat(leaky)).toBeLessThan(daytimeHeat(efficient))
  })

  it('revises the lab forecast after simulated noon without using wall-clock time', () => {
    const state = createInitialState(defaultConfig, at)
    const preset = applyPreset('changingForecast', defaultConfig, state)
    const noon = localTimeOnDay(at, defaultConfig.location.timeZone, '12:00')
    expect(revisedPresetForecast('changingForecast', preset.forecast, noon - STEP_MS)).toBe(preset.forecast)
    const changed = revisedPresetForecast('changingForecast', preset.forecast, noon)
    expect(changed.source).toBe('demo')
    expect(weatherAt(changed.hours, noon).tiltedWm2).toBeLessThan(weatherAt(preset.forecast.hours, noon).tiltedWm2)
    expect(revisedPresetForecast('changingForecast', changed, noon + STEP_MS)).toBe(changed)
  })

  it('adds unexpected showers only at the simulated event time for every baseline', () => {
    const config = structuredClone(defaultConfig)
    const initial = createInitialState(config, at)
    const scenario = applyPreset('demandSpike', config, initial)
    const eventAt = localTimeOnDay(at, config.location.timeZone, '18:00')
    expect(scenario.config.household.guests).toBe(0)
    expect(presetDemandL('demandSpike', scenario.config, eventAt - STEP_MS)).toBe(0)
    expect(presetDemandL('demandSpike', scenario.config, eventAt)).toBe(84)
    const rows = runComparison(scenario.config, { ...scenario.state, at: eventAt }, scenario.forecast, { hours: 2, presetId: 'demandSpike' })
    expect(rows.every((row) => row.requestedL === 84)).toBe(true)
  })
})

describe('scientific comparisons', () => {
  it('withholds savings when service differs or the baseline consumed zero', () => {
    const baseline = { ...blankMetrics(), electricityKWh: 5, requestedL: 168, deliveredL: 168 }
    expect(savingsPercent(baseline, { ...baseline, electricityKWh: 3 })).toBe(40)
    expect(savingsPercent(baseline, { ...baseline, electricityKWh: 2, deliveredL: 162 })).toBeNull()
    expect(savingsPercent({ ...baseline, electricityKWh: 0 }, baseline)).toBeNull()
  })

  it('compares identical demand and distinguishes equipment from control effects', () => {
    const config = structuredClone(defaultConfig)
    const state = { ...createInitialState(config, at), at: localTimeOnDay(at, config.location.timeZone, '19:30') }
    const rows = runComparison(config, state, forecastFrom(config, state.at, () => ({})), { hours: 2 })
    expect(rows).toHaveLength(6)
    expect(new Set(rows.map((row) => row.requestedL)).size).toBe(1)
    expect(rows.find((row) => row.id === 'reactive')?.equipment).toBe('hybrid')
    expect(rows.find((row) => row.id === 'solarReactive')?.equipment).toBe(rows.find((row) => row.id === 'predictive')?.equipment)
    for (const row of rows) {
      expect(row.deliveredL + row.unmetL).toBeCloseTo(row.requestedL, 10)
      expect(row.costEUR).toBeCloseTo(row.electricityKWh * 0.25, 10)
    }
  })
})

describe('storage temperature scheduling', () => {
  function temperatureExample() {
    const config = structuredClone(defaultConfig)
    config.solar.enabled = false
    config.household.people = 0
    config.household.windows = [{ id: 'target', days: ALL_DAYS, start: '10:00', end: '12:00', targetC: 55 }]
    const state = { ...createInitialState(config, at), tank: { upperC: 45, lowerC: 25 } }
    return { config, state, weather: forecastFrom(config, state.at, () => ({ temperatureC: 10 })) }
  }

  it('reaches the scheduled target before start and avoids reheating after the period ends', () => {
    const { config, state, weather } = temperatureExample()
    const plan = calculatePlan(config, state, weather, { alternatives: false, horizonHours: 6 })
    const start = localTimeOnDay(at, config.location.timeZone, '10:00')
    const end = localTimeOnDay(at, config.location.timeZone, '12:00')
    expect(plan.temperature?.startAt).toBe(start)
    expect(plan.temperature?.endAt).toBe(end)
    expect(plan.temperature?.predictedAtStartC).toBeCloseTo(55, 0)
    expect(plan.temperature?.service).toMatchObject({ checkpoints: 9, compliantCheckpoints: 9 })
    expect(plan.temperature?.heatingStartAt).toBeLessThan(start)
    expect(plan.temperature?.electricityKWh).toBeGreaterThan(0)
    expect(plan.steps.filter((step) => step.at >= end).every((step) => step.metrics.electricityKWh === 0)).toBe(true)
    expect(plan.feasible).toBe(true)
  })

  it('tracks temperature checkpoints for actual simulated intervals, even with no water draw', () => {
    const { config, state, weather } = temperatureExample()
    const start = localTimeOnDay(at, config.location.timeZone, '10:00')
    const current = { ...state, at: start, tank: { upperC: 55, lowerC: 45 } }
    const next = advance(config, current, weather, { heatPump: false, resistance: false })
    expect(next.last?.temperatureService).toEqual({ checkpoints: 2, compliantCheckpoints: 2, belowDegreeHours: 0, aboveDegreeHours: 0 })
    expect(Object.values(next.ledger)[0].temperatureService).toEqual(next.last?.temperatureService)
  })

  it('reports an infeasible temperature above the safety limit without a volumetric shortfall', () => {
    const { config, state, weather } = temperatureExample()
    config.household.windows[0].targetC = 65
    config.tank.maxC = 58
    const plan = calculatePlan(config, state, weather, { alternatives: false, horizonHours: 6 })
    expect(plan.feasible).toBe(false)
    expect(plan.reason).toBe('shortfall')
    expect(plan.shortfallL).toBe(0)
    expect(plan.temperature?.compliant).toBe(false)
    expect(plan.temperature?.service.belowDegreeHours).toBeGreaterThan(0)
    expect(plan.temperature?.predictedAtStartC).toBeLessThanOrEqual(58)
    expect(plan.steps.every((step) => step.tank.upperC <= 58)).toBe(true)
  })

  it('models real elapsed slots in both clock changes and intersects simultaneous schedules', () => {
    const { config } = temperatureExample()
    config.household.windows = [{ id: 'transition', days: ALL_DAYS, start: '03:00', end: '04:00', targetC: 55 }]
    for (const [day, expected] of [[Date.UTC(2026, 2, 29, 10), 1], [Date.UTC(2026, 9, 25, 10), 8]]) {
      const start = startOfDay(day, config.location.timeZone)
      const stop = endOfDay(day, config.location.timeZone)
      const targets = temperatureSchedule(config, start, (stop - start) / STEP_MS).filter(Boolean)
      expect(targets).toHaveLength(expected)
      expect(targets.filter((target) => target?.atStart)).toHaveLength(1)
    }
    config.household.windows = [
      { id: 'first', days: ALL_DAYS, start: '08:05', end: '09:00', targetC: 55 },
      { id: 'second', days: ALL_DAYS, start: '08:15', end: '09:15', targetC: 60 },
    ]
    const targets = temperatureSchedule(config, at, 4)
    expect(targets[0]).toMatchObject({ atStart: true, minutes: 10, startAt: at + 5 * 60_000 })
    expect(targets[1]).toMatchObject({ minC: 55, maxC: 60, startMinC: 59.5, startMaxC: 60 })
    expect(targets[2]).toMatchObject({ atStart: false, minC: 55, maxC: 60 })
  })

  it('compares the same number of required liters and temperature checks and withholds unequal savings', () => {
    const { config, state, weather } = temperatureExample()
    const lowService = { ...blankMetrics(), electricityKWh: 1, costEUR: .25,
      temperatureService: { checkpoints: 3, compliantCheckpoints: 2, belowDegreeHours: .5, aboveDegreeHours: 0 } }
    const fullService = { ...lowService, electricityKWh: 2, costEUR: .5,
      temperatureService: { ...lowService.temperatureService, compliantCheckpoints: 3, belowDegreeHours: 0 } }
    expect(temperatureCompliancePercent(lowService)).toBeCloseTo(66.67)
    expect(savingsKWh(fullService, lowService)).toBeNull()
    expect(costSavingsEUR(fullService, lowService)).toBeNull()
    expect(savingsPercent(fullService, lowService)).toBeNull()
    expect(costSavingsEUR(fullService, { ...fullService, costEUR: .4 })).toBeCloseTo(.1)
    const rows = runComparison(config, state, weather, { hours: 6 })
    expect(rows.every((row) => row.temperatureService?.checkpoints === 9)).toBe(true)
    expect(rows.find((row) => row.id === 'solarReactive')?.equipment).toBe(rows.find((row) => row.id === 'predictive')?.equipment)
  })
})

import { describe, expect, it } from 'vitest'
import { addMetrics, blankMetrics, createInitialState, defaultConfig, STEP_MS } from './config'
import { calculatePlan } from './optimization'
import { heatPumpThermal } from './physics'
import { applyPreset, presetDemandL, revisedPresetForecast } from './presets'
import type { PresetId } from './presets'
import { advance, idleAction } from './simulation'
import { endOfDay, localTimeOnDay, mixedShowerL, weatherAt } from './time'
import type { Action } from './types'

const referenceDay = Date.UTC(2026, 0, 15, 12)

function scenario(id: PresetId) {
  const config = structuredClone(defaultConfig)
  config.household.people = 2
  config.household.windows[0].targetC = 55
  return applyPreset(id, config, createInitialState(config, referenceDay))
}

describe('scenario-aware planning', () => {
  it('replays the same actions under colder and sunnier weather without hiding the risk', () => {
    const { config, state, forecast } = scenario('solarUncertainty')
    const plan = calculatePlan(config, state, forecast, { horizonHours: 24 })
    const [expected, adverse, favorable] = plan.projections
    expect(plan.feasible).toBe(true)
    expect(expected).toMatchObject({ scenario: 'expected', electricityKWh: 0, shortfallL: 0 })
    expect(expected.predictedAtStartC).toBeCloseTo(55, 0)
    for (const [projection, hours] of [[adverse, forecast.conservative], [favorable, forecast.optimistic]] as const) {
      const at = plan.temperature!.startAt
      const replayed = plan.steps.filter((step) => step.at < at)
        .reduce((current, step) => advance(config, current, { ...forecast, hours }, step.action), state)
      expect(projection.predictedAtStartC).toBeCloseTo(replayed.tank.upperC, 8)
      expect(projection.temperatureService.compliantCheckpoints).toBeLessThan(expected.temperatureService.compliantCheckpoints)
    }
  })

  it('keeps the incoming plan only when it is still competitive and avoids a tariff spike', () => {
    const { config, state: initial, forecast } = scenario('priceSpike')
    const { timeZone } = config.location
    const end = endOfDay(initial.at, timeZone)
    const peakStart = localTimeOnDay(initial.at, timeZone, '17:00')
    const peakEnd = localTimeOnDay(initial.at, timeZone, '21:00')
    let state = initial
    let metrics = blankMetrics()
    let incumbent: Action[] | undefined
    let peakKWh = 0
    while (state.at < end) {
      const plan = calculatePlan(config, state, forecast, { horizonHours: 24, alternatives: false, incumbent })
      const inPeak = state.at >= peakStart && state.at < peakEnd
      state = advance(config, state, forecast, plan.steps[0].action)
      if (inPeak) peakKWh += state.last!.electricityKWh
      metrics = addMetrics(metrics, state.last!)
      incumbent = plan.steps.slice(1).map(({ action }) => action)
    }
    expect(metrics.unmetL).toBe(0)
    expect(metrics.temperatureService).toMatchObject({ checkpoints: 9, compliantCheckpoints: 9 })
    expect(peakKWh).toBeLessThan(.01)
    expect(metrics.costEUR).toBeLessThan(.08)
  })

  it('adjusts a prior schedule when clouds clear while preserving the temperature target', () => {
    const { config, state, forecast } = scenario('lateCloudBreak')
    const revisionAt = localTimeOnDay(state.at, config.location.timeZone, '13:00')
    let current = state
    while (current.at < revisionAt) current = advance(config, current, forecast, idleAction)
    expect(revisedPresetForecast('lateCloudBreak', forecast, revisionAt - STEP_MS)).toBe(forecast)
    const revised = revisedPresetForecast('lateCloudBreak', forecast, revisionAt)
    expect(revised).not.toBe(forecast)
    expect(revisedPresetForecast('lateCloudBreak', revised, revisionAt + STEP_MS)).toBe(revised)
    const earlier = calculatePlan(config, current, forecast, { horizonHours: 11, alternatives: false })
    const incumbent = earlier.steps.map(({ action }) => action)
    const updated = calculatePlan(config, current, revised, { horizonHours: 11, alternatives: false, incumbent })
    expect(updated.feasible).toBe(true)
    expect(updated.electricityKWh).toBeLessThan(earlier.electricityKWh)
  })

  it('learns about each surprise draw only when the interval begins', () => {
    const { config, state } = scenario('backToBackDraws')
    const at = (time: string) => localTimeOnDay(state.at, config.location.timeZone, time)
    const draws = ['17:00', '17:45', '18:15'].map((time) => presetDemandL('backToBackDraws', config, at(time)))
    expect(draws).toEqual(Array(3).fill(mixedShowerL(config)))
    expect(presetDemandL('backToBackDraws', config, at('17:30'))).toBe(0)
    expect(presetDemandL('backToBackDraws', config, at('18:30'))).toBe(0)
  })

  it('reschedules within the day after successive draws while keeping evening service', () => {
    const { config, state: initial, forecast } = scenario('backToBackDraws')
    const until = endOfDay(initial.at, config.location.timeZone)
    let state = initial
    let metrics = blankMetrics()
    let incumbent: Action[] | undefined
    while (state.at < until) {
      const extraDemandL = presetDemandL('backToBackDraws', config, state.at)
      const plan = calculatePlan(config, state, forecast, { horizonHours: 24, alternatives: false, extraDemandL, incumbent })
      state = advance(config, state, forecast, plan.steps[0].action, { extraDemandL })
      metrics = addMetrics(metrics, state.last!)
      incumbent = plan.steps.slice(1).map(({ action }) => action)
    }
    expect(metrics.deliveredL).toBeCloseTo(210)
    expect(metrics.temperatureService).toMatchObject({ checkpoints: 9, compliantCheckpoints: 9 })
    expect(metrics.resistanceElectricityKWh).toBeLessThan(.4)
    expect(metrics.electricityKWh).toBeLessThan(2)
  })

  it('uses the available backup when heat pump power is insufficient near a deadline', () => {
    const { config, state, forecast } = scenario('lateRecovery')
    const plan = calculatePlan(config, state, forecast, { horizonHours: 4, alternatives: false })
    const withoutBackup = calculatePlan({ ...config, resistance: { ...config.resistance, enabled: false } },
      state, forecast, { horizonHours: 4, alternatives: false })
    expect(plan.feasible).toBe(true)
    expect(plan.steps.some((step) => step.metrics.resistanceElectricityKWh > 0)).toBe(true)
    expect(withoutBackup.feasible).toBe(false)
    expect(withoutBackup.temperature!.predictedAtStartC).toBeLessThan(54.5)
  })

  it('includes defrost losses while checking both temperature windows independently', () => {
    const frost = scenario('humidFrost')
    const weather = weatherAt(frost.forecast.hours, frost.state.at)
    expect(weather.temperatureC).toBeGreaterThanOrEqual(-6)
    expect(weather.temperatureC).toBeLessThanOrEqual(6)
    expect(heatPumpThermal(frost.config.heatPump, frost.state.tank.lowerC, weather).cop)
      .toBeLessThan(heatPumpThermal(frost.config.heatPump, frost.state.tank.lowerC, { ...weather, humidityPct: 40 }).cop)
    const { config, state, forecast } = scenario('splitWindows')
    const plan = calculatePlan(config, state, forecast, { horizonHours: 24 })
    expect(plan.feasible).toBe(true)
    expect(plan.projections[0].temperatureService).toMatchObject({ checkpoints: 16, compliantCheckpoints: 16 })
    expect(plan.steps.filter((step) => step.temperatureTarget?.atStart).map((step) => step.temperatureTarget?.targetC))
      .toEqual([52, 55])
  })

  it('keeps the same operating schedule whether explanations are requested or skipped', () => {
    const { config, state, forecast } = scenario('splitWindows')
    const explained = calculatePlan(config, state, forecast, { horizonHours: 24 })
    const direct = calculatePlan(config, state, forecast, { horizonHours: 24, alternatives: false })
    expect(direct.steps.map(({ action }) => action)).toEqual(explained.steps.map(({ action }) => action))
    expect(direct.projections).toEqual(explained.projections)
    expect(direct.alternatives).toHaveLength(0)
  })

  it('preserves equipment safety and does not buy energy to correct passive overheating', () => {
    const { config, state, forecast } = scenario('sunnyWinter')
    const hot = calculatePlan(config, state, forecast, { horizonHours: 24 })
    expect(hot.feasible).toBe(false)
    expect(hot.projections[0].temperatureService.aboveDegreeHours).toBeGreaterThan(0)
    expect(hot.steps.every((step) => step.action === idleAction)).toBe(true)
    expect(hot.steps.every((step) => step.tank.upperC <= config.tank.maxC)).toBe(true)
  })
})

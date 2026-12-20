import { describe, expect, it } from 'vitest'
import { applyPreset, createInitialState, defaultConfig, localTimeOnDay, STEP_MS, weatherAt } from '../core'
import { compute, overrideForecast } from './compute'
import type { Rollout } from './compute'

const date = Date.UTC(2026, 11, 6)
const at = (clock: string) => localTimeOnDay(date, defaultConfig.location.timeZone, clock)

describe('simulation jobs', () => {
  it('updates the operating forecast during a forward run and retains the replay baseline', () => {
    const scenario = applyPreset('changingForecast', defaultConfig, createInitialState(defaultConfig, date))
    const result = compute({
      kind: 'advance', ...scenario, state: { ...scenario.state, at: at('11:45') },
      target: at('12:15'), presetId: 'changingForecast', weatherOverride: null, urgentL: 0, extraDemandL: 0,
    }) as Rollout
    expect(result.samples).toHaveLength(2)
    expect(result.forecast.models).toContain('revised')
    expect(scenario.forecast.models).not.toContain('revised')
    expect(result.state.last?.weather.tiltedWm2).toBeLessThan(weatherAt(scenario.forecast.hours, at('12:00')).tiltedWm2 / 2)
  })

  it('applies queued water to a single interval and records the prediction', () => {
    const scenario = applyPreset('sunnyWinter', defaultConfig, createInitialState(defaultConfig, date))
    const result = compute({
      kind: 'advance', ...scenario, target: scenario.state.at + STEP_MS * 2, presetId: 'sunnyWinter', weatherOverride: null,
      urgentL: 0, extraDemandL: 42,
    }) as Rollout
    expect(result.samples.map((sample) => sample.requestedL)).toEqual([42, 0])
    expect(result.samples.every((sample) => sample.predictedUpperC !== null)).toBe(true)
    expect(result.state.last?.demandL).toBe(0)
  })

  it('allows a daylight irradiance override in a no-solar scenario while keeping night dark', () => {
    const scenario = applyPreset('noSolar', defaultConfig, createInitialState(defaultConfig, date))
    const forecast = overrideForecast(scenario.forecast, { tiltedWm2: 640 }, scenario.config)
    expect(weatherAt(forecast.hours, at('02:00')).tiltedWm2).toBe(0)
    expect(weatherAt(forecast.hours, at('12:00')).tiltedWm2).toBe(640)
  })
})

import { describe, expect, it } from 'vitest'
import { assessMeasuredReadiness } from './safety'
import type { ReadinessSnapshot } from './safety'

const at = Date.UTC(2026, 11, 6)
const input: ReadinessSnapshot = {
  at, connected: true, manualOverride: { mode: 'automatic' },
  tank: { at, quality: 'measured', value: { upperC: 55, lowerC: 45 } },
  policy: {
    maximumStoredC: 65, maximumDeliveryC: 49, sensorStaleAfterMs: 180_000,
    independentHighLimit: true, independentAntiScalding: true,
    hygieneProgram: { dueAt: at, targetC: 60, holdingMinutes: 45 },
  },
}

describe('future commissioning readiness', () => {
  it('routes manual stop, communication loss and stale measurements to a hold', () => {
    expect(assessMeasuredReadiness({ ...input, manualOverride: { mode: 'stop', until: null } })).toEqual({ status: 'hold', reason: 'manualStop' })
    expect(assessMeasuredReadiness({ ...input, connected: false })).toEqual({ status: 'hold', reason: 'communicationLost' })
    expect(assessMeasuredReadiness({ ...input, tank: { ...input.tank!, at: at - 240_000 } })).toEqual({ status: 'hold', reason: 'staleSensor' })
  })

  it('requires commissioned limits and real data before exposing hygiene status', () => {
    expect(assessMeasuredReadiness({ ...input, tank: { ...input.tank!, quality: 'simulated' } })).toEqual({ status: 'hold', reason: 'sensorUnavailable' })
    expect(assessMeasuredReadiness({ ...input, policy: null })).toEqual({ status: 'hold', reason: 'equipmentLimit' })
    expect(assessMeasuredReadiness({ ...input, tank: { ...input.tank!, value: { upperC: 65, lowerC: 55 } } })).toEqual({ status: 'hold', reason: 'equipmentLimit' })
    expect(assessMeasuredReadiness(input)).toEqual({ status: 'ready', hygieneDue: true })
  })
})

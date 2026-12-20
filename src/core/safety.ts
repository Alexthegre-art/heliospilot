import type { CommissionedSafetyPolicy, DeviceReading, FailSafeReason, ManualOverride } from './devices'
import type { TankState } from './types'

export type PlanningSafety =
  | { status: 'ready'; hygieneDue: boolean }
  | { status: 'hold'; reason: FailSafeReason }

export interface ReadinessSnapshot {
  at: number
  connected: boolean
  tank: DeviceReading<TankState> | null
  manualOverride: ManualOverride
  policy: CommissionedSafetyPolicy | null
}

/** Evaluates readiness for future commissioning. It has no execution or device dependency. */
export function assessMeasuredReadiness({ at, connected, tank, manualOverride, policy }: ReadinessSnapshot): PlanningSafety {
  if (manualOverride.mode === 'stop' && (manualOverride.until === null || at < manualOverride.until)) {
    return { status: 'hold', reason: 'manualStop' }
  }
  if (!connected) return { status: 'hold', reason: 'communicationLost' }
  if (!tank?.value || tank.quality === 'unavailable' || tank.quality === 'simulated') {
    return { status: 'hold', reason: 'sensorUnavailable' }
  }
  if (!policy || !policy.independentAntiScalding || !policy.independentHighLimit
    || ![policy.maximumDeliveryC, policy.maximumStoredC, policy.sensorStaleAfterMs].every(Number.isFinite)
    || policy.sensorStaleAfterMs <= 0 || policy.maximumDeliveryC <= 0 || policy.maximumDeliveryC > policy.maximumStoredC
    || policy.maximumStoredC >= 100
    || (policy.hygieneProgram && (!Number.isFinite(policy.hygieneProgram.dueAt) || !Number.isFinite(policy.hygieneProgram.targetC)
      || !Number.isFinite(policy.hygieneProgram.holdingMinutes) || policy.hygieneProgram.holdingMinutes <= 0
      || policy.hygieneProgram.targetC <= 0 || policy.hygieneProgram.targetC > policy.maximumStoredC))) {
    return { status: 'hold', reason: 'equipmentLimit' }
  }
  if (tank.quality === 'stale' || !Number.isFinite(tank.at) || tank.at > at || at - tank.at > policy.sensorStaleAfterMs) {
    return { status: 'hold', reason: 'staleSensor' }
  }
  const { upperC, lowerC } = tank.value
  if (![upperC, lowerC].every((temperature) => Number.isFinite(temperature) && temperature >= 0)) {
    return { status: 'hold', reason: 'sensorUnavailable' }
  }
  if (Math.max(upperC, lowerC) >= policy.maximumStoredC) return { status: 'hold', reason: 'equipmentLimit' }
  return { status: 'ready', hygieneDue: !!policy.hygieneProgram && at >= policy.hygieneProgram.dueAt }
}

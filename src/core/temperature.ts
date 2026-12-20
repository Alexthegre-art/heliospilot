import type { TemperatureService } from './types'

export interface TemperatureTarget {
  targetC: number
  minC: number
  maxC: number
  atStart: boolean
  startAt: number
  endAt: number
  minutes: number
  /** Bounds at simultaneous starts, intersected with any ongoing window. */
  startMinC: number
  startMaxC: number
}

const START_TOLERANCE_C = 0.5
const PRECISION_C = 1e-6

export function newTemperatureTarget(targetC: number, startAt: number, endAt: number, minutes: number, atStart: boolean): TemperatureTarget {
  return {
    targetC, startAt, endAt, minutes, atStart,
    minC: targetC - 5, maxC: targetC + 5,
    startMinC: targetC - (atStart ? START_TOLERANCE_C : 5),
    startMaxC: targetC + (atStart ? START_TOLERANCE_C : 5),
  }
}

/** Multiple active windows keep the intersection of their tolerances, even if it is empty. */
export function overlapTargets(a: TemperatureTarget, b: TemperatureTarget): TemperatureTarget {
  return {
    targetC: Math.max(a.targetC, b.targetC),
    minC: Math.max(a.minC, b.minC),
    maxC: Math.min(a.maxC, b.maxC),
    atStart: a.atStart || b.atStart,
    startAt: Math.min(a.startAt, b.startAt),
    endAt: Math.max(a.endAt, b.endAt),
    minutes: Math.max(a.minutes, b.minutes),
    startMinC: Math.max(a.startMinC, b.startMinC),
    startMaxC: Math.min(a.startMaxC, b.startMaxC),
  }
}

export function gradeTemperature(target: TemperatureTarget, startingC: number, beforeDrawC: number, endingC: number, stepMinutes: number): TemperatureService {
  // The slot curve is modeled from its start, pre-draw peak and post-draw endpoint.
  const missingC = Math.max(0, target.minC - Math.min(startingC, endingC))
  const excessC = Math.max(0, Math.max(startingC, beforeDrawC, endingC) - target.maxC)
  const startMissing = target.atStart ? Math.max(0, target.startMinC - startingC) : 0
  const startExcess = target.atStart ? Math.max(0, startingC - target.startMaxC) : 0
  return {
    checkpoints: 1 + Number(target.atStart),
    compliantCheckpoints: Number(missingC <= PRECISION_C && excessC <= PRECISION_C)
      + Number(target.atStart && startMissing <= PRECISION_C && startExcess <= PRECISION_C),
    belowDegreeHours: (missingC * target.minutes + startMissing * stepMinutes) / 60,
    aboveDegreeHours: (excessC * target.minutes + startExcess * stepMinutes) / 60,
  }
}

export function blankTemperatureService(): TemperatureService {
  return { checkpoints: 0, compliantCheckpoints: 0, belowDegreeHours: 0, aboveDegreeHours: 0 }
}

export function addTemperatureService(a: TemperatureService, b: TemperatureService): TemperatureService {
  return {
    checkpoints: a.checkpoints + b.checkpoints,
    compliantCheckpoints: a.compliantCheckpoints + b.compliantCheckpoints,
    belowDegreeHours: a.belowDegreeHours + b.belowDegreeHours,
    aboveDegreeHours: a.aboveDegreeHours + b.aboveDegreeHours,
  }
}

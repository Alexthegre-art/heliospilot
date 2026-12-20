import { STEP_MS, WATER_KWH_PER_L_K } from './config'
import { estimatedCOP, usableWaterL } from './physics'
import { idleAction, plantStep, type PlantState, type StepContext } from './simulation'
import { enoughWater, searchActions, SERVICE_EPS, stepObjective, URGENT_LIMIT_STEPS } from './planSearch'
import type { SearchGoal } from './planSearch'
import { addTemperatureService, blankTemperatureService, type TemperatureTarget } from './temperature'
import { demandSchedule, householdIsAway, intervalTariffAt, mixedShowerL, temperatureSchedule, weatherAt } from './time'
import type { Action, Config, Plan, PlanAlternative, PlanOptions, PlanReason, PlanStep, PlanWeatherProjection, SimulationState, TemperatureService, WeatherForecast, WeatherHour } from './types'

interface Outcome {
  steps: PlanStep[]
  electricityKWh: number
  resistanceKWh: number
  costEUR: number
  objective: number
  highestHeatingRate: number
  shortfallL: number
  solarKWh: number
  lossKWh: number
  readyAt: number | null
  firstActionAt: number | null
  temperatureService: TemperatureService
  firstWindow?: {
    target: TemperatureTarget
    predictedAtStartC: number | null
    service: TemperatureService
    heatingStartAt: number | null
    heatingHours: number
    electricityKWh: number
    costEUR: number
  }
}

function replay(config: Config, state: SimulationState, contexts: StepContext[], actions: readonly Action[], params: SearchGoal, collectSteps: boolean): Outcome {
  let plant: PlantState = state
  let electricityKWh = 0
  let resistanceKWh = 0
  let costEUR = 0
  let objective = 0
  let highestHeatingRate = -Infinity
  let resistanceWasOn = state.last?.action.resistance ?? false
  let shortfallL = 0
  let solarKWh = 0
  let lossKWh = 0
  let firstActionAt: number | null = null
  let temperatureService = blankTemperatureService()
  const target = contexts.find((context) => context.temperatureTarget)?.temperatureTarget
  const firstWindow: Outcome['firstWindow'] = target ? {
    target, predictedAtStartC: null, service: blankTemperatureService(), heatingStartAt: null, heatingHours: 0, electricityKWh: 0, costEUR: 0,
  } : undefined
  const checkReadiness = params.targetL > 0 && (!firstWindow || params.urgentL > 0)
  const initialUsable = checkReadiness ? enoughWater(config, plant, params.targetL) : 0
  let readyAt = checkReadiness && initialUsable >= params.targetL - SERVICE_EPS ? state.at : null
  let urgentPeakL = initialUsable
  const steps: PlanStep[] = []
  contexts.forEach((context, index) => {
    const initialUpperC = plant.tank.upperC
    const { metrics, next, beforeDraw } = plantStep(config, plant, context, actions[index] ?? idleAction)
    objective += stepObjective(config, context, next, metrics, plant.heatPumpOn, resistanceWasOn)
    resistanceWasOn = metrics.action.resistance
    plant = next
    electricityKWh += metrics.electricityKWh
    resistanceKWh += metrics.resistanceElectricityKWh
    costEUR += metrics.costEUR
    shortfallL += metrics.unmetL
    solarKWh += metrics.solarKWh
    lossKWh += metrics.lossKWh
    if (metrics.action.heatPump || metrics.action.resistance) {
      firstActionAt ??= context.at
      highestHeatingRate = Math.max(highestHeatingRate, context.rate)
    }
    const active = context.temperatureTarget
    if (metrics.temperatureService) temperatureService = addTemperatureService(temperatureService, metrics.temperatureService)
    if (firstWindow && context.at < firstWindow.target.endAt) {
      if (metrics.action.heatPump || metrics.action.resistance) firstWindow.heatingStartAt ??= context.at
      firstWindow.heatingHours += Math.max(metrics.heatPumpHours, metrics.resistanceHours)
      firstWindow.electricityKWh += metrics.electricityKWh
      firstWindow.costEUR += metrics.costEUR
      if (active && metrics.temperatureService) {
        firstWindow.service = addTemperatureService(firstWindow.service, metrics.temperatureService)
        if (active.atStart && firstWindow.predictedAtStartC === null && context.at <= firstWindow.target.startAt) firstWindow.predictedAtStartC = initialUpperC
        const inRange = active.atStart
          ? initialUpperC >= active.startMinC - 1e-6 && initialUpperC <= active.startMaxC + 1e-6
          : initialUpperC >= active.minC - 1e-6 && initialUpperC <= active.maxC + 1e-6
        if (params.urgentL <= 0 && readyAt === null && inRange) readyAt = Math.max(context.at, firstWindow.target.startAt)
      }
    }
    if (readyAt === null && checkReadiness && index < params.deadline) {
      const readyVolume = enoughWater(config, params.urgentL > 0 ? next : { ...next, tank: beforeDraw }, params.targetL)
      urgentPeakL = Math.max(urgentPeakL, readyVolume)
      if (readyVolume >= params.targetL - SERVICE_EPS) readyAt = context.at + STEP_MS
    }
    if (collectSteps) {
      metrics.availableL = usableWaterL(config, plant.tank)
      steps.push({ at: context.at, action: actions[index] ?? idleAction, weather: context.weather, tank: plant.tank, metrics, demandL: context.demandL, rateEURPerKWh: context.rate, availableL: metrics.availableL, temperatureTarget: active })
    }
  })
  if (params.urgentL > 0 && readyAt === null) shortfallL += Math.max(0, params.urgentL - urgentPeakL)
  return {
    steps, electricityKWh, resistanceKWh, costEUR, objective, highestHeatingRate, shortfallL, solarKWh, lossKWh,
    readyAt, firstActionAt, temperatureService, firstWindow,
  }
}

function riskWeather(expected: WeatherHour, conservative: WeatherHour, weight: number): WeatherHour {
  return {
    ...expected,
    temperatureC: expected.temperatureC * (1 - weight) + conservative.temperatureC * weight,
    tiltedWm2: expected.tiltedWm2 * (1 - weight) + conservative.tiltedWm2 * weight,
    humidityPct: expected.humidityPct * (1 - weight) + conservative.humidityPct * weight,
  }
}

function planReason(config: Config, state: SimulationState, outcome: Outcome, immediate: Outcome | undefined, weatherDriven: boolean, urgentL: number): PlanReason {
  const first = outcome.steps.find((step) => step.metrics.action.heatPump || step.metrics.action.resistance)
  const initial = outcome.steps[0]
  if (outcome.shortfallL > SERVICE_EPS || outcome.temperatureService.compliantCheckpoints < outcome.temperatureService.checkpoints) return 'shortfall'
  if (urgentL > 0) return 'urgent'
  if (householdIsAway(config.household, state.at) && !outcome.steps.some((step) => step.demandL > 0)) return 'away'
  if (weatherDriven) return 'conservative'
  const firstDemand = outcome.steps.find((step) => step.demandL > 0)
  if (outcome.solarKWh > 0.08 && outcome.steps.some((step) => step.metrics.solarKWh > 0 && (!first || step.at < first.at) && (!firstDemand || step.at < firstDemand.at))) return 'solar'
  if (!first) return 'ready'
  if (first.at === state.at && first.metrics.action.resistance) return 'boost'
  if (first.at > state.at) {
    if (initial.rateEURPerKWh - first.rateEURPerKWh > 0.01) return 'cheap'
    if (first.metrics.action.heatPump && first.weather.temperatureC - initial.weather.temperatureC >= 1.5 && first.metrics.heatPumpCOP > estimatedCOP(config.heatPump, state.tank.lowerC, initial.weather, !state.heatPumpOn) + 0.1) return 'warmer'
    if (immediate && immediate.lossKWh - outcome.lossKWh > 0.012) return 'reduceLoss'
  }
  if (first.metrics.action.resistance) return 'boost'
  return 'heatPump'
}

function alternative(id: PlanAlternative['id'], candidate: Outcome, selected: Outcome): PlanAlternative {
  const moreTemperatureMisses = candidate.temperatureService.checkpoints - candidate.temperatureService.compliantCheckpoints
    > selected.temperatureService.checkpoints - selected.temperatureService.compliantCheckpoints
  const reason = candidate.shortfallL > selected.shortfallL + SERVICE_EPS || moreTemperatureMisses ? 'shortfall'
    : candidate.electricityKWh > selected.electricityKWh + 0.005 ? 'moreElectricity'
      : candidate.costEUR > selected.costEUR + 0.005 ? 'moreCost'
        : selected.readyAt !== null && (candidate.readyAt === null || candidate.readyAt > selected.readyAt) ? 'later'
          : 'tradeoff'
  return { id, reason, electricityKWh: candidate.electricityKWh, costEUR: candidate.costEUR, shortfallL: candidate.shortfallL, readyAt: candidate.readyAt }
}

function missedCheckpoints(outcome: Outcome) {
  const service = outcome.temperatureService
  return service.checkpoints - service.compliantCheckpoints
}

function temperatureError(outcome: Outcome) {
  return outcome.temperatureService.belowDegreeHours + outcome.temperatureService.aboveDegreeHours
}

function meetsService(outcome: Outcome) {
  return outcome.shortfallL <= SERVICE_EPS && missedCheckpoints(outcome) === 0
}

interface EvaluatedPlan {
  actions: readonly Action[]
  expected: Outcome
  adverse: Outcome
  favorable: Outcome
  exposure: number
}

function weatherExposure(config: Config, outcome: Outcome) {
  const temperature = temperatureError(outcome) * config.tank.capacityL * config.tank.upperFraction
  const volume = outcome.shortfallL * Math.max(0, config.household.showerC - config.tank.inletC)
  // Convert a one-hour temperature deficit and undelivered water into the same thermal energy scale.
  return (temperature + volume) * WATER_KWH_PER_L_K
}

function choosePlan(current: EvaluatedPlan, candidate: EvaluatedPlan, goal: SearchGoal, riskWeight: number) {
  const difference = (a: number, b: number) => Math.round((a - b) / SERVICE_EPS)
  const a = candidate.expected
  const b = current.expected
  const volume = difference(a.shortfallL, b.shortfallL)
  const thermal = missedCheckpoints(a) - missedCheckpoints(b) || difference(temperatureError(a), temperatureError(b))
  const urgency = (a.readyAt ?? Infinity) === (b.readyAt ?? Infinity) ? 0
    : (a.readyAt ?? Infinity) < (b.readyAt ?? Infinity) ? -1 : 1
  const service = Number(meetsService(b)) - Number(meetsService(a))
    || (goal.urgentL > 0 ? volume || urgency || thermal : thermal || volume)
  const score = a.objective - b.objective + riskWeight * (candidate.exposure - current.exposure)
  return (service || score) < -1e-8 ? candidate : current
}

function rescheduleFirstRun(actions: readonly Action[], horizon: number, shifts: number[]): Action[][] {
  const heating = (action: Action) => action.heatPump || action.resistance
  const start = actions.findIndex(heating)
  if (start < 0) return []
  let end = start + 1
  while (end < actions.length && heating(actions[end])) end += 1

  const variants: Action[][] = []
  for (const shift of shifts) {
    const from = start + shift
    const until = end + shift
    if (from < 0 || until > horizon) continue
    if (actions.slice(end, until).some(heating)) continue
    const shifted = Array.from({ length: Math.max(actions.length, until) }, (_, index) => {
      if (index >= from && index < until) return actions[start + index - from]
      if (index >= start && index < end) return idleAction
      return actions[index] ?? idleAction
    })
    variants.push(shifted)
  }
  return variants
}

function weatherProjection(scenario: PlanWeatherProjection['scenario'], outcome: Outcome): PlanWeatherProjection {
  return {
    scenario, electricityKWh: outcome.electricityKWh, costEUR: outcome.costEUR, shortfallL: outcome.shortfallL,
    readyAt: outcome.readyAt, predictedAtStartC: outcome.firstWindow?.predictedAtStartC ?? null,
    temperatureService: outcome.temperatureService,
  }
}

export function calculatePlan(config: Config, state: SimulationState, forecast: WeatherForecast, options: PlanOptions = {}): Plan {
  const count = Math.max(1, Math.min(192, Math.ceil((options.horizonHours ?? 48) * 4)))
  const urgentL = Math.max(0, options.urgentL ?? 0)
  const demands = demandSchedule(config, state.at, count)
  const targets = temperatureSchedule(config, state.at, count)
  const activeUntil = options.firstTemperatureWindowOnly ? targets.find(target => target)?.endAt : undefined
  if (activeUntil !== undefined) {
    for (let index = Math.ceil((activeUntil - state.at) / STEP_MS); index < count; index += 1) {
      demands[index] = 0
      targets[index] = undefined
    }
  }
  const firstStepAt = Math.max(state.at, Math.min(state.at + STEP_MS - 1, options.firstStepAt ?? state.at))
  const firstStepFraction = (state.at + STEP_MS - firstStepAt) / STEP_MS
  demands[0] *= firstStepFraction
  demands[0] += Math.max(0, options.extraDemandL ?? 0)
  const firstDemandIndex = demands.findIndex((value) => value > 0)
  let targetL = urgentL
  if (urgentL === 0) {
    for (let index = firstDemandIndex; index >= 0 && index < count && demands[index] > 0; index += 1) targetL += demands[index]
    if (targetL === 0 && !householdIsAway(config.household, state.at)) targetL = mixedShowerL(config)
  }
  const common = {
    targetL, urgentL,
    deadline: urgentL > 0 ? URGENT_LIMIT_STEPS : firstDemandIndex > 0 ? firstDemandIndex : firstDemandIndex === 0 ? 1 : count,
  }
  const expected: StepContext[] = demands.map((demandL, index) => {
    const at = index === 0 ? firstStepAt : state.at + index * STEP_MS
    const target = targets[index]
    const band = options.maintenanceBandC
    const temperatureTarget = target ? {
      ...target,
      minC: band !== undefined ? Math.max(target.minC, target.targetC - band) : target.minC,
      maxC: band !== undefined ? Math.min(target.maxC, target.targetC + band) : target.maxC,
      startMaxC: band !== undefined ? Math.min(target.maxC, target.targetC + band) : target.startMaxC,
      minutes: index === 0 ? Math.min(target.minutes, firstStepFraction * STEP_MS / 60_000) : target.minutes,
    } : undefined
    return { at, demandL, rate: intervalTariffAt(config.tariff, at, config.location.timeZone), weather: weatherAt(forecast.hours, at),
      temperatureTarget, heatPumpAllowed: options.heatPumpAllowedAt?.(at), resistanceAllowed: options.resistanceAllowedAt?.(at),
      effectivePumpOutputFactor: options.effectivePumpOutputFactor,
      liveHeatSetpointC: options.liveHeatSetpointC,
      durationHours: index === 0 ? firstStepFraction * STEP_MS / 3_600_000 : undefined }
  })
  const searchLength = Math.max(
    expected.findLastIndex(({ demandL, temperatureTarget }) => demandL > SERVICE_EPS || temperatureTarget) + 1,
    urgentL > 0 ? Math.min(count, URGENT_LIMIT_STEPS) : 0,
  )
  const { heatPump } = config
  const equipmentRisk = Boolean(heatPump.enabled && (heatPump.profile || heatPump.calibration?.outputRange || heatPump.calibration?.copRange))
  const demandBuffer = config.preference === 'availability' ? .15 : 0
  const adverse: StepContext[] = forecast.conservative.length || equipmentRisk || demandBuffer > 0 ? expected.map((step, index) => ({
    ...step,
    weather: forecast.conservative.length ? weatherAt(forecast.conservative, step.at) : step.weather,
    hardwareRiskWeight: Number(equipmentRisk),
    demandL: step.demandL + (step.demandL - (index === 0 ? Math.max(0, options.extraDemandL ?? 0) : 0)) * demandBuffer,
  })) : expected
  const favorable = forecast.optimistic.length ? expected.map((step) => ({
    ...step, weather: weatherAt(forecast.optimistic, step.at),
  })) : expected
  const riskWeight = config.preference === 'availability' ? 1.5
    : { low: .3, medium: .16, high: .06 }[forecast.confidence] * (config.preference === 'cost' ? .35 : 1)
  const evaluate = (actions: readonly Action[]): EvaluatedPlan => {
    const nominal = replay(config, state, expected, actions, common, false)
    const cold = adverse === expected ? nominal : replay(config, state, adverse, actions, common, false)
    const sunny = favorable === expected ? nominal : replay(config, state, favorable, actions, common, false)
    return {
      actions, expected: nominal, adverse: cold, favorable: sunny,
      exposure: (adverse === expected ? 0 : weatherExposure(config, cold))
        + (favorable === expected ? 0 : weatherExposure(config, sunny) * .65),
    }
  }
  const passive = evaluate([])
  let winner = passive
  let pumpOnly: EvaluatedPlan | undefined
  let weatherDriven = false
  const canImprove = passive.expected.shortfallL > SERVICE_EPS || passive.expected.temperatureService.belowDegreeHours > 1e-8
  if (searchLength > 0 && (canImprove || meetsService(passive.expected) && passive.exposure * riskWeight > SERVICE_EPS)) {
    const horizon = expected.slice(0, searchLength)
    const nominal = searchActions(config, state, horizon, common, 21)
    winner = choosePlan(winner, evaluate(nominal), common, riskWeight)
    if (options.incumbent?.length) {
      winner = choosePlan(winner, evaluate(options.incumbent.slice(0, searchLength)), common, riskWeight)
    }
    if (config.preference === 'cost' && urgentL <= 0) {
      const rates = horizon.map(({ rate }) => rate)
      const lowestRate = Math.min(...rates)
      const spread = Math.max(...rates) - lowestRate
      const rateCeiling = lowestRate + spread * .3
      if (spread > .075 && winner.expected.highestHeatingRate > rateCeiling) {
        const shifted = evaluate(searchActions(config, state, horizon, common, 20, 'all', rateCeiling))
        winner = choosePlan(winner, shifted, common, riskWeight)
      }
    }
    if (adverse !== expected && weatherExposure(config, winner.adverse) * riskWeight > SERVICE_EPS) {
      const weight = config.preference === 'availability' ? 1 : { low: .55, medium: .35, high: .2 }[forecast.confidence]
      const guard = horizon.map((step, index) => {
        const stress = adverse[index]
        return {
          ...step, weather: riskWeather(step.weather, stress.weather, weight),
          demandL: step.demandL + (stress.demandL - step.demandL) * weight,
          hardwareRiskWeight: (stress.hardwareRiskWeight ?? 0) * weight,
        }
      })
      const guarded = evaluate(searchActions(config, state, guard, common, 15))
      const selected = choosePlan(winner, guarded, common, riskWeight)
      weatherDriven = selected === guarded && guarded.adverse.firstActionAt !== winner.adverse.firstActionAt
      winner = selected
    }
    if (config.heatPump.enabled && winner.expected.resistanceKWh > SERVICE_EPS) {
      pumpOnly = evaluate(searchActions(config, state, horizon, common, 17, 'pumpOnly'))
      const selected = choosePlan(winner, pumpOnly, common, riskWeight)
      if (selected === pumpOnly) weatherDriven = false
      winner = selected
    }
    const firstRun = winner.actions.find(action => action.heatPump || action.resistance)
    const warmWindow = options.compareWarmWindows && firstRun?.heatPump && !firstRun.resistance
    const firstWindow = winner.expected.firstWindow?.service
    if (urgentL <= 0 && (meetsService(winner.expected) || warmWindow && firstWindow && firstWindow.compliantCheckpoints === firstWindow.checkpoints)) {
      const before = winner
      const shifts = warmWindow ? [-16, -12, -8, -4, -2, -1, 1, 2, 4, 8, 12, 16] : [-4, -2, -1, 1, 2, 4]
      for (const shifted of rescheduleFirstRun(before.actions, searchLength, shifts)) {
        const candidate = evaluate(shifted)
        if (warmWindow && missedCheckpoints(candidate.adverse) > missedCheckpoints(before.adverse)) continue
        winner = choosePlan(winner, candidate, common, riskWeight)
      }
      if (winner !== before && winner.expected.firstActionAt !== before.expected.firstActionAt) weatherDriven = false
    }
  }
  const selected = replay(config, state, expected, winner.actions, common, true)
  const risk = winner.adverse
  const alternatives: PlanAlternative[] = []
  let immediate: Outcome | undefined
  if (options.alternatives !== false) {
    immediate = replay(config, state, expected,
      searchActions(config, state, expected.slice(0, Math.max(1, searchLength)), common, 14, 'immediate'), common, false)
    const heatPumpOnly = pumpOnly?.expected ?? (winner.expected.resistanceKWh <= SERVICE_EPS && meetsService(winner.expected)
      ? winner.expected
      : replay(config, state, expected, searchActions(config, state, expected.slice(0, searchLength), common, 14, 'pumpOnly'), common, false))
    alternatives.push(alternative('passive', passive.expected, selected), alternative('immediate', immediate, selected),
      alternative('pumpOnly', heatPumpOnly, selected))
  }
  const projections = [weatherProjection('expected', selected)]
  if (adverse !== expected) projections.push(weatherProjection('adverse', winner.adverse))
  if (favorable !== expected) projections.push(weatherProjection('favorable', winner.favorable))
  return {
    steps: selected.steps, targetL, readyAt: selected.readyAt, firstActionAt: selected.firstActionAt,
    feasible: meetsService(selected), shortfallL: selected.shortfallL,
    electricityKWh: selected.electricityKWh, costEUR: selected.costEUR, solarKWh: selected.solarKWh,
    reason: planReason(config, state, selected, immediate, weatherDriven, urgentL), alternatives,
    riskShortfallL: risk.shortfallL, riskReadyAt: risk.readyAt,
    projections,
    temperature: selected.firstWindow ? {
      targetC: selected.firstWindow.target.targetC,
      startAt: selected.firstWindow.target.startAt, endAt: selected.firstWindow.target.endAt,
      predictedAtStartC: selected.firstWindow.predictedAtStartC,
      service: selected.firstWindow.service, conservativeService: risk.firstWindow?.service ?? selected.firstWindow.service,
      compliant: selected.firstWindow.service.compliantCheckpoints === selected.firstWindow.service.checkpoints,
      heatingStartAt: selected.firstWindow.heatingStartAt, heatingHours: selected.firstWindow.heatingHours,
      electricityKWh: selected.firstWindow.electricityKWh, costEUR: selected.firstWindow.costEUR,
    } : undefined,
  }
}

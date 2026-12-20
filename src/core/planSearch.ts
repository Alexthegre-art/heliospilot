import { STEP_HOURS, STEP_MINUTES, STEP_MS, WATER_KWH_PER_L_K } from './config'
import { heatPumpThermal, usableWaterL } from './physics'
import { canRequestPump, combinedAction, idleAction, passiveStep, plantStep, pumpAction, pumpMustRun, resistanceAction } from './simulation'
import type { PlantState, StepContext } from './simulation'
import type { Action, Config, SimulationState, StepMetrics } from './types'

export const SERVICE_EPS = .01
export const URGENT_LIMIT_STEPS = 24

export interface SearchGoal {
  targetL: number
  urgentL: number
  deadline: number
}

type Restriction = 'all' | 'pumpOnly' | 'immediate'

interface SearchNode {
  plant: PlantState
  parent: SearchNode | null
  action: Action
  objective: number
  unmetL: number
  missedCheckpoints: number
  temperatureError: number
  upcomingStartError: number
  urgentAt: number | null
  urgentPeakL: number
  lastResistance: boolean
}

const preferences = {
  efficiency: { energy: 1, cost: .035, loss: .15, cycle: .035 },
  cost: { energy: .04, cost: 1, loss: .075, cycle: .025 },
  balanced: { energy: .55, cost: .45, loss: .15, cycle: .05 },
  availability: { energy: .65, cost: .35, loss: .1, cycle: .04 },
} as const

export function enoughWater(config: Config, plant: PlantState, targetL: number): number {
  return config.household.showerC <= config.tank.inletC ? targetL : usableWaterL(config, plant.tank)
}

/** Price has a reference of €0.25 per kWh-equivalent. Losses, cycling and avoidable heat are smaller tie-breakers. */
export function stepObjective(config: Config, context: StepContext, next: PlantState, metrics: StepMetrics,
  pumpWasOn: boolean, resistanceWasOn: boolean): number {
  const weights = preferences[config.preference]
  const started = (metrics.action.heatPump && !pumpWasOn) || (metrics.action.resistance && !resistanceWasOn)
  const target = context.temperatureTarget
  const aboveFloor = target ? Math.max(0, next.tank.upperC - target.minC) * target.minutes / 60 : 0
  return metrics.electricityKWh * weights.energy + metrics.costEUR / .25 * weights.cost
    + metrics.lossKWh * weights.loss + Number(started) * weights.cycle + aboveFloor * .012
}

function compare(a: SearchNode, b: SearchNode, urgentL: number): number {
  const temperature = Math.round((a.temperatureError + a.upcomingStartError) / SERVICE_EPS)
    - Math.round((b.temperatureError + b.upcomingStartError) / SERVICE_EPS)
  const missedCheckpoints = a.missedCheckpoints - b.missedCheckpoints
  if (urgentL <= 0 && (missedCheckpoints !== 0 || temperature !== 0)) return missedCheckpoints || temperature
  const unmet = Math.round(a.unmetL / SERVICE_EPS) - Math.round(b.unmetL / SERVICE_EPS)
  if (unmet !== 0) return unmet
  if (urgentL > 0) {
    const urgentTimeDifference = (a.urgentAt ?? Number.MAX_SAFE_INTEGER) - (b.urgentAt ?? Number.MAX_SAFE_INTEGER)
    if (urgentTimeDifference !== 0) return urgentTimeDifference
    const peak = Math.round(b.urgentPeakL / SERVICE_EPS) - Math.round(a.urgentPeakL / SERVICE_EPS)
    if (a.urgentAt === null && peak !== 0) return peak
  }
  return missedCheckpoints || temperature || a.objective - b.objective
}

function nextActions(config: Config, plant: PlantState, context: StepContext, restriction: Restriction, first: boolean): Action[] {
  const pump = canRequestPump(config, plant, context)
  const resistance = restriction !== 'pumpOnly' && context.resistanceAllowed !== false && config.resistance.enabled && config.resistance.powerKW > 0
  if (pump && (pumpMustRun(config, plant) || first && restriction === 'immediate')) return resistance ? [pumpAction, combinedAction] : [pumpAction]
  if (first && restriction === 'immediate' && !pump && resistance) return [resistanceAction]
  if (!pump) return resistance ? [idleAction, resistanceAction] : [idleAction]
  return resistance ? [idleAction, pumpAction, resistanceAction, combinedAction] : [idleAction, pumpAction]
}

interface PreheatTarget {
  upperLimitC: number
  lowerCarry: number
  uniformLimitC: number
}

function preheatTarget(config: Config, current: StepContext, next: StepContext | undefined, deadline: StepContext | undefined): PreheatTarget | undefined {
  const target = deadline?.temperatureTarget
  if (!target || !deadline || !next || current.temperatureTarget || next.temperatureTarget
    || deadline.at - next.at > 10 * 3_600_000) return undefined

  const rateRises = next.rate - current.rate >= .025
  if (!rateRises) {
    const pump = config.heatPump
    if (!pump.enabled || next.rate < current.rate || (next.weather.temperatureC > current.weather.temperatureC - 1
      && next.weather.humidityPct === current.weather.humidityPct)) return undefined
    const referenceWaterC = target.targetC - 7
    const before = heatPumpThermal(pump, referenceWaterC, current.weather)
    const after = heatPumpThermal(pump, referenceWaterC, next.weather)
    const performanceDrops = after.cop < before.cop * .9 || after.powerKW < before.powerKW * .8
    if (before.powerKW <= 0 || !performanceDrops) return undefined
  }

  // Solve the no-purchase heat-loss model backwards from the setpoint.
  const { tank } = config
  const hours = (deadline.at - next.at) / 3_600_000
  const capacity = tank.capacityL * WATER_KWH_PER_L_K
  const roomC = Math.max(0, Math.min(tank.maxC, tank.roomC))
  const retention = Math.exp(-tank.insulationWK / 1000 * hours / capacity)
  const stratification = Math.exp(-tank.mixingWK / 1000 * hours / (capacity * tank.upperFraction * (1 - tank.upperFraction)))
  const upperCarry = retention * (tank.upperFraction + (1 - tank.upperFraction) * stratification)
  const lowerCarry = retention - upperCarry
  const targetAboveRoom = target.targetC - roomC * (1 - retention)
  return { upperLimitC: targetAboveRoom / upperCarry, lowerCarry: lowerCarry / upperCarry, uniformLimitC: targetAboveRoom / retention }
}

function controlledActions(config: Config, actions: Action[], current: StepContext, next: StepContext | undefined,
  preheat: PreheatTarget | undefined, lowerC: number): Action[] {
  const target = current.temperatureTarget
  const upcoming = next?.temperatureTarget
  const limits: number[] = []
  if (upcoming?.atStart && upcoming.startMinC <= upcoming.startMaxC) {
    limits.push(Math.min(upcoming.startMaxC, upcoming.startMinC + .15), (upcoming.startMinC + upcoming.startMaxC) / 2)
  } else if (target && target.minC <= target.maxC) {
    // Estimate the top-layer drop from the energy carried by the requested mixed water.
    const upperVolume = config.tank.capacityL * config.tank.upperFraction
    const drawC = current.demandL * Math.max(0, config.household.showerC - config.tank.inletC) / upperVolume
    limits.push(Math.min(target.maxC, target.minC + .15 + drawC * .7))
    if (drawC > 1) limits.push(Math.min(target.maxC, target.minC + .15 + drawC))
  } else if (preheat) {
    limits.push(preheat.uniformLimitC, preheat.upperLimitC - preheat.lowerCarry * lowerC)
  }
  const specs = config.heatPump.profile?.specs
  const inverter = specs?.modulation?.value === 'inverter' && specs.minOutputKW !== undefined
  if (limits.length === 0 && !inverter) return actions
  const distinctLimits = [...new Set(limits.filter((limit) => Number.isFinite(limit) && limit > 0 && limit < config.tank.maxC))]
  return actions.flatMap((action) => {
    if (!action.heatPump && !action.resistance) return [action]
    const result = [action, ...distinctLimits.map((heatLimitC) => ({ ...action, heatLimitC }))]
    if (inverter && action.heatPump) {
      result.push({ ...action, heatPumpFraction: .55 })
      if (distinctLimits.length > 0) result.push({ ...action, heatPumpFraction: .55, heatLimitC: distinctLimits[0] })
    }
    return result
  })
}

/** Keep both well-charged tanks and hot upper layers over cooler water available to future slots. */
function prune(nodes: SearchNode[], width: number, goal: SearchGoal, upperFraction: number): SearchNode[] {
  if (nodes.length <= width) return nodes
  nodes.sort((a, b) => compare(a, b, goal.urgentL))
  const selected = new Set(nodes.slice(0, Math.ceil(width * .4)))
  const best = nodes[0]
  const viable = nodes.filter((node) => node.unmetL <= best.unmetL + SERVICE_EPS
    && node.missedCheckpoints <= best.missedCheckpoints && node.temperatureError <= best.temperatureError + SERVICE_EPS)
  const spread = viable.length >= width ? viable : nodes
  const buckets = new Map<number, SearchNode[]>()
  for (const node of spread) {
    const { upperC, lowerC } = node.plant.tank
    const key = Math.floor((upperC * upperFraction + lowerC * (1 - upperFraction)) / 1.5)
    const bucket = buckets.get(key)
    if (!bucket) buckets.set(key, [node, node])
    else if (upperC > bucket[1].plant.tank.upperC) bucket[1] = node
  }
  const levels = [...buckets.entries()].sort(([a], [b]) => a - b)
  const reserved = Math.min(Math.ceil((width - selected.size) * .75), levels.length)
  for (let index = 0; index < reserved; index += 1) {
    const point = reserved === 1 ? levels.at(-1)! : levels[Math.round(index * (levels.length - 1) / (reserved - 1))]
    const [lowestCost, upperHot] = point[1]
    selected.add(index % 2 === 0 ? upperHot : lowestCost)
  }
  for (const node of nodes) {
    if (selected.size >= width) break
    selected.add(node)
  }
  return [...selected]
}

export function searchActions(config: Config, state: SimulationState, contexts: StepContext[], goal: SearchGoal,
  width: number, restriction: Restriction = 'all', rateCeiling = Infinity): Action[] {
  const initialUsable = goal.urgentL > 0 ? enoughWater(config, state, goal.targetL) : 0
  const capOn = Math.ceil(config.heatPump.minOnMinutes / STEP_MINUTES)
  const capOff = Math.ceil(config.heatPump.minOffMinutes / STEP_MINUTES)
  let frontier: SearchNode[] = [{
    plant: state, parent: null, action: idleAction, objective: 0, unmetL: 0, missedCheckpoints: 0,
    temperatureError: 0, upcomingStartError: 0, urgentPeakL: initialUsable,
    urgentAt: goal.urgentL > 0 && initialUsable >= goal.urgentL - SERVICE_EPS ? state.at : null,
    lastResistance: state.last?.action.resistance ?? false,
  }]
  const deadlines: (StepContext | undefined)[] = new Array(contexts.length)
  let nextDeadline: StepContext | undefined
  for (let index = contexts.length - 1; index >= 0; index -= 1) {
    deadlines[index] = nextDeadline
    if (contexts[index].temperatureTarget?.atStart) nextDeadline = contexts[index]
  }
  contexts.forEach((context, index) => {
    const deduplicated = new Map<string, SearchNode>()
    const upcoming = contexts[index + 1]?.temperatureTarget
    const fineTemperature = context.temperatureTarget || upcoming?.atStart
    const preheat = preheatTarget(config, context, contexts[index + 1], deadlines[index])
    for (const current of frontier) {
      const passive = passiveStep(config, current.plant, context)
      const available = context.rate <= rateCeiling ? nextActions(config, current.plant, context, restriction, index === 0) : [idleAction]
      const actions = controlledActions(config, available, context, contexts[index + 1], preheat, passive.tank.lowerC)
      const fullPump = heatPumpThermal(config.heatPump, passive.tank.lowerC, context.weather, !current.plant.heatPumpOn)
      let modulatedPump: ReturnType<typeof heatPumpThermal> | undefined
      for (const action of actions) {
        const pump = action.heatPumpFraction === undefined ? fullPump
          : modulatedPump ??= heatPumpThermal(config.heatPump, passive.tank.lowerC, context.weather, !current.plant.heatPumpOn, action.heatPumpFraction)
        const { next, metrics } = plantStep(config, current.plant, context, action, passive, pump)
        const grade = metrics.temperatureService
        let urgentAt = current.urgentAt
        let urgentPeakL = current.urgentPeakL
        if (urgentAt === null && goal.urgentL > 0 && index < URGENT_LIMIT_STEPS) {
          const usableL = enoughWater(config, next, goal.targetL)
          urgentPeakL = Math.max(urgentPeakL, usableL)
          if (usableL >= goal.urgentL - SERVICE_EPS) urgentAt = context.at + STEP_MS
        }
        const node: SearchNode = {
          plant: next, parent: current, action, urgentAt, urgentPeakL, unmetL: current.unmetL + metrics.unmetL,
          objective: current.objective + stepObjective(config, context, next, metrics, current.plant.heatPumpOn, current.lastResistance),
          missedCheckpoints: current.missedCheckpoints + (grade ? grade.checkpoints - grade.compliantCheckpoints : 0),
          temperatureError: current.temperatureError + (grade ? grade.belowDegreeHours + grade.aboveDegreeHours : 0),
          upcomingStartError: upcoming?.atStart ? STEP_HOURS * (
            Math.max(0, upcoming.startMinC - next.tank.upperC) + Math.max(0, next.tank.upperC - upcoming.startMaxC)
          ) : 0,
          lastResistance: metrics.action.resistance,
        }
        const lock = next.heatPumpOn ? `+${Math.min(capOn, next.heatPumpRunSteps)}` : `-${Math.min(capOff, next.heatPumpOffSteps)}`
        const key = `${Math.round(next.tank.upperC * (fineTemperature ? 4 : 1.15))}:${Math.round(next.tank.lowerC * 1.15)}:${lock}:${Number(metrics.action.resistance)}`
        const found = deduplicated.get(key)
        if (!found || compare(node, found, goal.urgentL) < 0) deduplicated.set(key, node)
      }
    }
    frontier = prune([...deduplicated.values()], width, goal, config.tank.upperFraction)
  })
  let node = frontier.reduce((best, candidate) => compare(candidate, best, goal.urgentL) < 0 ? candidate : best)
  const actions: Action[] = []
  while (node.parent) {
    actions.push(node.action)
    node = node.parent
  }
  return actions.reverse()
}

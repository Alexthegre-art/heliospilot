import { appendFile, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { createInitialState, STEP_MS } from '../src/core/config'
import { calculatePlan } from '../src/core/optimization'
import { dayKey } from '../src/core/time'
import type { Config } from '../src/core/types'
import type { BoxPlannerStatus } from '../src/hardware/boxPlannerStatus'
import type { HeatingBlock } from '../src/hardware/boxDecision'
import type { ControllerReading } from '../src/hardware/controllerStatus'
import { defaultWeatherRequest, OpenMeteoWeatherProvider } from '../src/weather'
import type { CachedForecastPayload } from '../src/weather/cache'
import { dhwHours } from './dhw-hours'
import { createBoxSolarLearning, readLiveSolar } from './box-solar'
import { planBoxHeating } from './box-heat-plan'
import { createBoxDecisionLog } from './box-decisions'
import { createBoxPumpLearning } from './box-pump-learning'
import { projectBoxDay } from './box-projection'
import { estimateBoxDay } from './box-energy-stats'
import type { BoxEnergyStats } from '../src/hardware/boxEnergyStats'

const directory = workerData.directory as string
const forecastFile = join(directory, 'weather-forecast.json')
const recordDecision = createBoxDecisionLog(directory)
let decisionAt: number | undefined
async function recordCommand(device: 'pump' | 'relay', at: number, status: number, confirmed = false) {
  const day = new Date(at).toISOString().slice(0, 10)
  await appendFile(join(directory, 'telemetry', `${day}.commands.jsonl`),
    JSON.stringify({ at, device, status, decisionAt, ...(confirmed && { confirmedAt: Date.now() }) }) + '\n', { mode: 0o600 }).catch(() => undefined)
}
let cached: { key: string; value: CachedForecastPayload } | null | undefined
let firstForecast = true
const weather = new OpenMeteoWeatherProvider({ refreshMs: 3_600_000, pastDays: 2, cache: {
  async get(key) {
    if (cached === undefined) {
      try { cached = JSON.parse(await readFile(forecastFile, 'utf8')) } catch { cached = null }
    }
    return cached?.key === key ? cached.value : undefined
  },
  async put(key, value) {
    cached = { key, value }
    await writeFile(`${forecastFile}.new`, JSON.stringify(cached), { mode: 0o600, flush: true })
    await rename(`${forecastFile}.new`, forecastFile)
  },
} })
const learnSolar = createBoxSolarLearning(directory)
const learnPump = createBoxPumpLearning(directory)
const hours = dhwHours(process.env)
let last: BoxPlannerStatus = { state: 'setup', checkedAt: Date.now() }
let planned: { revision: string; minute: number; tankC: number; weatherAt: number; learningKey: string; pausedUntil: number } | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let running = false
let queued = false
let relayWindow: { slot: number; enabled: boolean } | undefined
let pumpWindow: { slot: number; targetC: number; endAt: number } | undefined
let dailyStats: { key: string; value?: BoxEnergyStats } | undefined

function report(result: BoxPlannerStatus) {
  last = result
  parentPort?.postMessage(result)
}

async function reportPause(state: Exclude<BoxPlannerStatus['state'], 'planned'>, checkedAt: number, tankC?: number) {
  decisionAt = await recordDecision({ at: checkedAt, state })
  report({ state, checkedAt, tankC })
}

async function update() {
  const checkedAt = Date.now()
  let household: { revision: string; config: Config } | undefined
  try { household = JSON.parse(await readFile(join(directory, 'admin-setup.json'), 'utf8')) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (!household?.config) return reportPause('setup', checkedAt)

  const request = defaultWeatherRequest(household.config)
  const force = firstForecast
  firstForecast = false
  const forecast = await weather.getForecast(request, { force, signal: AbortSignal.timeout(12_000) })
  const usableForecast = forecast.updatedAt !== null && checkedAt - forecast.updatedAt <= 6 * 3_600_000
  parentPort?.postMessage({ type: 'weather', request, forecast: usableForecast ? forecast : null })

  const response = await fetch('http://127.0.0.1:4173/api/controller/status', { signal: AbortSignal.timeout(5000) })
  if (!response.ok) return reportPause('temperature', checkedAt)
  const reading = await response.json() as ControllerReading
  const pausedUntil = reading.hotWaterPause?.until ?? 0
  const { heatPump } = reading
  const tankC = heatPump?.tankC
  if (heatPump?.status !== 'live' || tankC == null || !Number.isFinite(tankC)) {
    return reportPause('temperature', checkedAt)
  }

  if (!usableForecast || forecast.updatedAt === null) {
    return reportPause('forecast', checkedAt, tankC)
  }
  const learning = await learnSolar(household.config, forecast.hours, checkedAt)
  const pumpLearning = await learnPump(household.config, forecast.hours, checkedAt)
  const learningKey = JSON.stringify([learning.points, learning.lastObservation?.at, learning.response, pumpLearning])
  const config = { ...household.config, solar: { ...household.config.solar, observedResponse: learning.response },
    resistance: { ...household.config.resistance, thermalRetention: .65 * (household.config.resistance.thermalRetention ?? 1) } }
  const planAt = Date.now()
  const slot = Math.floor(planAt / STEP_MS)
  const minute = Math.floor(planAt / 60_000)
  const armed = household.revision === process.env.HELIOPILOT_APPROVED_SETUP_REVISION &&
    /^[a-f0-9]{64}$/.test(process.env.HELIOPILOT_HEATING_KEY ?? '')
  const resistanceArmed = armed && config.resistance.enabled
  const heatPumpArmed = armed && config.heatPump.enabled && process.env.HELIOPILOT_DHW_ENABLED === '1'
  if (last.state === 'planned' && planned?.revision === household.revision && planned.minute === minute &&
    planned.tankC === tankC && planned.weatherAt === forecast.updatedAt && planned.learningKey === learningKey &&
    planned.pausedUntil === pausedUntil) {
    await maybeDhw(heatPumpArmed, reading, household.revision)
    await maybePulse(resistanceArmed, reading, household.revision)
    return report({ ...last, checkedAt })
  }

  // The installation supplies one tank reading. Uniform layers are a planning estimate.
  const state = { ...createInitialState(config, planAt), tank: { upperC: tankC, lowerC: tankC } }
  const remaining = (slot + 1) * STEP_MS - planAt
  const options = { alternatives: false, firstStepAt: planAt, firstTemperatureWindowOnly: true, maintenanceBandC: 2,
    effectivePumpOutputFactor: pumpLearning.factor, compareWarmWindows: true, liveHeatSetpointC: heatPump.targetC ?? undefined,
    heatPumpAllowedAt: (at: number) => at >= pausedUntil && hours.allows(at) && (at !== planAt || heatPump.dhwEnabled === true || remaining >= 180_000),
    resistanceAllowedAt: (at: number) => at >= pausedUntil && (at !== planAt || (reading.status === 'live' && remaining >= 195_000)),
  }
  const { plan, strategy } = planBoxHeating(config, state, forecast, options)
  const targetC = plan.temperature?.targetC
  const targetAt = plan.temperature?.startAt ?? plan.readyAt
  const firstHeatPumpAt = plan.steps.find(step => step.metrics.action.heatPump)?.at ?? null
  const firstResistanceAt = plan.steps.find(step => step.metrics.action.resistance)?.at ?? null
  pumpWindow = heatPumpArmed && plan.steps[0]?.metrics.action.heatPump && targetC !== undefined &&
    targetC === heatPump.targetC && targetC <= config.tank.maxC
    ? { slot, targetC, endAt: Math.min(plan.temperature?.endAt ?? Infinity, (slot + (plan.steps[1]?.metrics.action.heatPump ? 2 : 1)) * STEP_MS) } : undefined
  let relayOnlyFallback = false
  let operatingPlan = plan
  if (resistanceArmed) {
    const backupConfig = { ...config, heatPump: { ...config.heatPump, enabled: false } }
    relayOnlyFallback = !heatPumpArmed || targetC !== heatPump.targetC
    const backup = relayOnlyFallback ? calculatePlan(backupConfig, state, forecast, options) : plan
    operatingPlan = backup
    const action = backup.steps[0]?.action
    const insideWindow = !backup.temperature || planAt + 195_000 <= backup.temperature.endAt
    relayWindow = { slot, enabled: insideWindow && !!backup.steps[0]?.metrics.action.resistance &&
      (action?.heatLimitC === undefined || tankC < action.heatLimitC - 1) }
  } else relayWindow = undefined
  const pumpBlock: HeatingBlock | undefined = config.heatPump.enabled
    ? !heatPumpArmed ? 'approval' : !hours.allows(checkedAt) ? 'quiet-hours'
      : targetC !== undefined && targetC !== heatPump.targetC ? 'target-mismatch'
        : targetC !== undefined && targetC > config.tank.maxC ? 'tank-limit'
          : heatPump.dhwEnabled === null ? 'device-unavailable' : undefined
    : undefined
  const round = (value: number | null | undefined) => value == null ? null : Math.round(value * 10) / 10
  const temperature = plan.temperature
  decisionAt = await recordDecision({ state: 'planned', at: checkedAt, plan: {
    revision: household.revision,
    tankC, targetC: targetC ?? null, targetAt, firstPumpAt: firstHeatPumpAt, firstRelayAt: firstResistanceAt,
    pumpNow: Boolean(pumpWindow && !pumpBlock), relayNow: Boolean(relayWindow?.enabled),
    pumpBlock, relayOnlyFallback,
    reason: plan.reason, strategy, forecastAt: forecast.updatedAt, confidence: forecast.confidence,
    outdoorC: round(plan.steps[0]?.weather.temperatureC),
    solarBeforeTargetKWh: round(plan.steps.reduce((sum, step) => step.at < (targetAt ?? checkedAt)
      ? sum + step.metrics.solarKWh : sum, 0)) ?? 0,
    solarSamples: learning.points, solarResponse: learning.response, pumpLearning,
    expectedC: round(temperature?.predictedAtStartC),
    adverseC: round(plan.projections.find(projection => projection.scenario === 'adverse')?.predictedAtStartC),
    service: temperature ? { covered: temperature.service.compliantCheckpoints,
      adverseCovered: temperature.conservativeService.compliantCheckpoints, total: temperature.service.checkpoints } : undefined,
  } })
  await maybeDhw(heatPumpArmed, reading, household.revision)
  if (resistanceArmed) await maybePulse(true, reading, household.revision)
  const liveSolar = config.solar.enabled ? await readLiveSolar(config, forecast.hours, directory, planAt,
    forecast.sunrise, plan.steps[0]?.metrics.solarKW ?? 0) : undefined
  const statisticsKey = JSON.stringify([dayKey(planAt, config.location.timeZone), household.revision, forecast.updatedAt,
    learningKey, heatPump.targetC])
  if (dailyStats?.key !== statisticsKey) {
    const value = await estimateBoxDay(directory, config, forecast, planAt, { heatPumpAllowedAt: hours.allows,
      effectivePumpOutputFactor: pumpLearning.factor, liveHeatSetpointC: heatPump.targetC ?? undefined, maintenanceBandC: 2 }).catch(() => undefined)
    dailyStats = { key: statisticsKey, value }
  }
  planned = { revision: household.revision, minute, tankC, weatherAt: forecast.updatedAt, learningKey, pausedUntil }
  report({ state: 'planned', checkedAt, tankC, feasible: plan.feasible, resistanceArmed, heatPumpArmed,
    heatPumpQuietHours: { from: hours.start, until: hours.end },
    targetEndAt: plan.temperature?.endAt, pumpLearning,
    projection: projectBoxDay(config, operatingPlan, planAt, tankC, relayOnlyFallback ? 'configured' : strategy, forecast.confidence),
    todayEnergy: dailyStats?.value, pausedUntil: pausedUntil || undefined,
    forecastAt: forecast.updatedAt, forecastSource: forecast.source === 'cached' ? 'cached' : 'live',
    solar: config.solar.enabled ? {
      kWh: plan.steps.filter(step => step.at < checkedAt + 24 * 3_600_000).reduce((sum, step) => sum + step.metrics.solarKWh, 0),
      ...liveSolar, forecastIrradiance: plan.steps[0]?.weather.tiltedWm2,
      samples: learning.points, samplesToday: learning.samplesToday, bands: learning.response.filter(band => band.calibrated).length,
      lastObservation: learning.lastObservation,
    } : undefined,
    firstHeatPumpAt, firstResistanceAt, targetAt })
}

async function maybeDhw(armed: boolean, reading: ControllerReading, revision: string) {
  const now = Date.now()
  if (!armed || !pumpWindow || reading.hotWaterPause || !hours.allows(now) || reading.heatPump?.status !== 'live' || reading.heatPump.dhwEnabled === null ||
    Math.floor(now / STEP_MS) !== pumpWindow.slot ||
    (!reading.heatPump.dhwEnabled && pumpWindow.endAt - now < 180_000)) return
  try {
    const latest = JSON.parse(await readFile(join(directory, 'admin-setup.json'), 'utf8'))
    if (latest.revision !== revision) return
    const reply = await fetch('http://127.0.0.1:4173/api/internal/dhw', {
      method: 'POST', headers: {
        Authorization: `Bearer ${process.env.HELIOPILOT_HEATING_KEY}`,
        'X-Heliopilot-Target': String(pumpWindow.targetC),
        'X-Heliopilot-Until': String(Math.min(pumpWindow.endAt, now + STEP_MS)),
      },
      signal: AbortSignal.timeout(35_000),
    })
    const confirmed = reply.headers.get('X-Heliopilot-DHW-Result') === 'started'
    if (confirmed || (!reading.heatPump.dhwEnabled && reply.status !== 204)) {
      await recordCommand('pump', now, reply.status, confirmed)
    }
  } catch {
    if (!reading.heatPump.dhwEnabled) await recordCommand('pump', now, 0)
  }
}

async function maybePulse(armed: boolean, reading: ControllerReading, revision: string) {
  const now = Date.now()
  if (!armed || !relayWindow?.enabled || reading.hotWaterPause || reading.status !== 'live' || reading.enabled !== false ||
    Math.floor(Date.now() / STEP_MS) !== relayWindow.slot || Date.now() % STEP_MS > STEP_MS - 195_000) return
  try {
    const latest = JSON.parse(await readFile(join(directory, 'admin-setup.json'), 'utf8'))
    if (latest.revision !== revision) return
    const reply = await fetch('http://127.0.0.1:4173/api/internal/resistance-pulse', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.HELIOPILOT_HEATING_KEY}` },
      signal: AbortSignal.timeout(10_000),
    })
    await recordCommand('relay', now, reply.status, reply.status === 204)
  } catch { await recordCommand('relay', now, 0) }
}

async function run() {
  if (running) { queued = true; return }
  running = true
  clearTimeout(timer)
  try { await update() } catch { await reportPause('unavailable', Date.now()) } finally {
    running = false
    const retry = last.state === 'temperature' || last.state === 'unavailable' ? 15_000 : 60_000
    timer = setTimeout(() => { void run() }, queued ? 0 : retry)
    queued = false
  }
}

parentPort?.on('message', () => { void run() })
void run()

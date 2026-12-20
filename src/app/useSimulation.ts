import { useEffect, useMemo, useRef, useState } from 'react'
import { advance, applyPreset, applyTankTemperatures, createInitialState, dayKey, defaultConfig, endOfDay, localTimeOnDay, mixedShowerL, presetIds, startOfDay, STEP_MS } from '../core'
import type { PresetId } from '../core'
import type { ComparisonResult, Config, Plan, WeatherForecast } from '../core/types'
import { restoreSimulation, saveSimulation } from '../storage/simulation'
import type { SavedSimulation } from '../storage/simulation'
import { readSharedSetup, writeSharedSetup, type SharedSetup } from '../storage/sharedSetup'
import { defaultWeatherRequest, getDemoForecast, getForecast } from '../weather'
import { overrideForecast, type Rollout } from './compute'
import type { Preferences, Speed, WeatherOverride } from './types'
import { runTask } from './worker'
import { applyCalibration, clearCalibration, createCalibration, installationKey } from '../adaptive'
import type { CalibrationState } from '../adaptive'

const EMPTY_PLAN: Plan = {
  steps: [], readyAt: null, firstActionAt: null, targetL: 0, feasible: true, shortfallL: 0,
  reason: 'ready', alternatives: [], electricityKWh: 0, costEUR: 0, solarKWh: 0,
  riskShortfallL: 0, riskReadyAt: null, projections: [],
}

function createSession(config: Config, at: number, preferences?: Preferences, demo = true): SavedSimulation {
  const start = demo ? localTimeOnDay(at, config.location.timeZone, '11:00') : Math.floor(at / STEP_MS) * STEP_MS
  const forecast = getDemoForecast(defaultWeatherRequest(config), start)
  const baselineAt = demo ? startOfDay(start, config.location.timeZone) : start
  const baselineState = createInitialState(config, baselineAt)
  if (!demo) baselineState.tank = applyTankTemperatures(config, { upperC: config.tank.inletC, lowerC: config.tank.inletC })
  const state = demo
    ? advance(config, createInitialState(config, start - STEP_MS), forecast, { heatPump: false, resistance: false })
    : baselineState
  return {
    version: 1, config, preferences: preferences ?? { language: 'el', theme: 'system', transparency: false, contrast: false },
    onboarded: false, state, startAt: baselineAt, baselineState, baselineConfig: config, baselineForecast: forecast,
    presetId: null, speed: 60, forecast, weatherOverride: null, history: state.ledger,
    historyThrough: demo ? { [dayKey(start, config.location.timeZone)]: start } : {},
    samples: [], pendingDrawL: 0, urgentL: 0,
  }
}

function covers(forecast: WeatherForecast, at: number) {
  return forecast.hours.length > 0 && forecast.hours[0].at <= at
    && forecast.hours[forecast.hours.length - 1].at >= at + 48 * 3_600_000
}

function thermalConfig(session: SavedSimulation) {
  const calibration = session.calibrations?.[installationKey(session.config)]
  return !session.presetId && calibration ? applyCalibration(session.config, calibration) : session.config
}

function retainHistory(current: SavedSimulation, result: Rollout) {
  const history = { ...current.history }
  const historyThrough = { ...current.historyThrough }
  const through: Record<string, number> = {}
  for (const sample of result.samples) {
    through[dayKey(sample.at - STEP_MS, current.config.location.timeZone)] = sample.at
  }
  for (const [day, at] of Object.entries(through)) {
    if (at >= (historyThrough[day] ?? 0)) {
      history[day] = result.state.ledger[day]
      historyThrough[day] = at
    }
  }
  for (const day of Object.keys(history).sort().slice(0, -90)) {
    delete history[day]
    delete historyThrough[day]
  }
  return { history, historyThrough }
}

export function useSimulation(monitored = false) {
  const [saved, setSaved] = useState(() => createSession(structuredClone(defaultConfig), Date.now()))
  const snapshot = useRef(saved)
  const [hydrated, setHydrated] = useState(false)
  const [sharedSetupStatus, setSharedSetupStatus] = useState<'idle' | 'saving' | 'saved' | 'failed' | 'conflict'>('idle')
  const sharedSetup = useRef<SharedSetup | undefined>(undefined)
  const canShareSetup = Boolean(sharedSetup.current)
  const savingSetup = useRef(false)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const [simulationError, setSimulationError] = useState(false)
  const [boostBaselineKWh, setBoostBaselineKWh] = useState<number | null>(null)
  const [planned, setPlanned] = useState<{ source: object; plan: Plan } | null>(null)
  const activeRun = useRef<AbortController | null>(null)
  const activeWeather = useRef<AbortController | null>(null)
  const planMemory = useRef<{ config: Config; plan: Plan } | null>(null)
  const { config, state, pendingDrawL, urgentL } = saved
  const calibration = saved.calibrations?.[installationKey(config)]
  const effectiveConfig = useMemo(() => !saved.presetId && calibration ? applyCalibration(config, calibration) : config, [calibration, config, saved.presetId])
  const weatherRequest = JSON.stringify(defaultWeatherRequest(config))
  const forecast = useMemo(() => overrideForecast(saved.forecast, saved.weatherOverride, config), [saved.forecast, saved.weatherOverride, config])
  const source = useMemo(() => ({
    config: effectiveConfig, state, forecast: saved.forecast, urgentL, extraDemandL: pendingDrawL,
    presetId: saved.presetId as PresetId | null, weatherOverride: saved.weatherOverride,
  }), [effectiveConfig, state, saved.forecast, urgentL, pendingDrawL, saved.presetId, saved.weatherOverride])
  const plan = planned?.source === source ? planned.plan : EMPTY_PLAN
  const planning = planned?.source !== source

  function update(patch: Partial<SavedSimulation>) {
    snapshot.current = { ...snapshot.current, ...patch }
    setSaved(snapshot.current)
  }

  useEffect(() => {
    let active = true
    const remote = location.protocol === 'https:' ? readSharedSetup().catch(() => undefined) : Promise.resolve(undefined)
    void Promise.all([restoreSimulation(), remote]).then(([restored, setup]) => {
      if (!active) return
      sharedSetup.current = setup
      if (setup?.config && (restored?.adminRevision !== setup.revision || !restored.onboarded)) {
        update({ ...createSession(setup.config, Date.now(), restored?.preferences, false),
          onboarded: true, setupMode: 'setup', adminRevision: setup.revision, calibrations: restored?.calibrations })
      } else if (restored) update(restored)
      setHydrated(true)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (hydrated) void saveSimulation(saved).catch(() => setStorageError(true))
  }, [saved, hydrated])

  useEffect(() => {
    if (!hydrated || !saved.onboarded || saved.setupMode !== 'setup' || saved.presetId) return
    const lifetime = new AbortController()
    const key = installationKey(config)
    let polling = false
    async function learn() {
      if (polling) return
      polling = true
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)])
        const response = await fetch('/api/controller/observations', { cache: 'no-store', signal })
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('text/plain')) return
        const log = await response.text()
        const previous = snapshot.current.calibrations?.[key]
        const learned = await runTask<CalibrationState>({
          kind: 'calibrate', config, calibration: previous ?? createCalibration(config),
          text: log, quality: 'measured', asOf: Date.now(),
        }, lifetime.signal)
        const latest = snapshot.current
        if (lifetime.signal.aborted || latest.config !== config || latest.presetId || latest.calibrations?.[key] !== previous) return
        if ((learned.streams.measured?.through ?? 0) <= (previous?.streams.measured?.through ?? 0)) return
        activeRun.current?.abort()
        update({ calibrations: { ...latest.calibrations, [key]: learned } })
      } catch {
        // Keep the last learned model while the optional logger is unavailable.
      } finally {
        polling = false
      }
    }
    void learn()
    const interval = setInterval(() => { void learn() }, 5 * 60_000)
    return () => {
      clearInterval(interval)
      lifetime.abort()
    }
  }, [config, hydrated, saved.onboarded, saved.presetId, saved.setupMode])

  useEffect(() => {
    if (!hydrated || !saved.onboarded) return
    const controller = new AbortController()
    const previous = planMemory.current?.config === source.config ? planMemory.current.plan.steps : undefined
    const alignedStart = previous?.findIndex(({ at }) => at === source.state.at) ?? -1
    const incumbent = alignedStart >= 0 ? previous?.slice(alignedStart).map(({ action }) => action) : undefined
    void runTask<Plan>({ kind: 'plan', ...source, incumbent }, controller.signal).then(
      (result) => {
        planMemory.current = { config: source.config, plan: result }
        setPlanned({ source, plan: result })
        setSimulationError(false)
      },
      () => {
        if (!controller.signal.aborted) {
          setPlanned({ source, plan: EMPTY_PLAN })
          setSimulationError(true)
        }
      },
    )
    return () => controller.abort()
  }, [hydrated, saved.onboarded, source])

  function stopRun() {
    setPlaying(false)
    activeRun.current?.abort()
  }

  async function loadWeather(force = false) {
    activeWeather.current?.abort()
    const controller = new AbortController()
    activeWeather.current = controller
    const request = defaultWeatherRequest(snapshot.current.config)
    const liveBox = canShareSetup && snapshot.current.setupMode === 'setup'
    setWeatherLoading(true)
    try {
      let result: WeatherForecast
      if (liveBox) {
        const reply = await fetch('/api/admin/weather', { cache: 'no-store', signal: controller.signal })
        if (!reply.ok) return
        const data = await reply.json() as { request: typeof request; forecast: WeatherForecast }
        if (JSON.stringify(data.request) !== JSON.stringify(request) || data.forecast.source === 'demo') return
        result = data.forecast
      } else {
        result = await getForecast(request, { force, signal: controller.signal })
      }
      if (activeWeather.current !== controller || controller.signal.aborted) return
      const current = snapshot.current
      if (current.presetId) return
      const next = liveBox || covers(result, current.state.at) ? result : getDemoForecast(request, current.state.at)
      if (JSON.stringify(request) !== JSON.stringify(defaultWeatherRequest(current.config))) return
      if (next.source !== 'demo' && next.source === current.forecast.source && next.updatedAt === current.forecast.updatedAt) return
      update({ forecast: next, baselineForecast: next })
    } catch {
      if (!liveBox && !controller.signal.aborted && !covers(snapshot.current.forecast, snapshot.current.state.at)) {
        update({ forecast: getDemoForecast(request, snapshot.current.state.at) })
      }
    } finally {
      if (activeWeather.current === controller) setWeatherLoading(false)
    }
  }

  useEffect(() => {
    if (!hydrated || !saved.onboarded || saved.presetId) return
    let lastAttempt = -Infinity
    const run = () => {
      const now = Date.now()
      if (now - lastAttempt < 10_000) return
      lastAttempt = now
      void loadWeather()
    }
    const resume = () => { if (document.visibilityState === 'visible') run() }
    const first = window.setTimeout(run, 450)
    const timer = window.setInterval(run, canShareSetup && saved.setupMode === 'setup' ? 60_000 : 30 * 60_000)
    window.addEventListener('online', run)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
      window.removeEventListener('online', run)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
      activeWeather.current?.abort()
    }
  }, [hydrated, saved.onboarded, saved.presetId, saved.setupMode, weatherRequest])

  function setConfig(next: Config) {
    stopRun()
    const current = snapshot.current
    const nextRequest = defaultWeatherRequest(next)
    const geometryChanged = JSON.stringify(nextRequest) !== JSON.stringify(defaultWeatherRequest(current.config))
    const newForecast = geometryChanged ? getDemoForecast(nextRequest, current.state.at) : current.forecast
    const equipmentChanged = geometryChanged || next.solar !== current.config.solar || next.heatPump !== current.config.heatPump
      || next.resistance !== current.config.resistance || next.tank !== current.config.tank
    update({
      config: next,
      state: {
        ...current.state, tank: applyTankTemperatures(next, current.state.tank),
        last: equipmentChanged ? null : current.state.last,
      },
      forecast: newForecast,
      baselineForecast: geometryChanged ? newForecast : current.baselineForecast,
      presetId: geometryChanged ? null : current.presetId,
    })
  }

  async function saveSharedSetup() {
    const current = snapshot.current
    if (!canShareSetup || savingSetup.current || !current.onboarded || current.setupMode === 'demo' || current.presetId) return
    savingSetup.current = true
    setSharedSetupStatus('saving')
    try {
      const revision = sharedSetup.current?.revision ?? current.adminRevision ?? '0'
      const setup = await writeSharedSetup(current.config, revision)
      sharedSetup.current = setup
      update({ adminRevision: setup.revision, setupMode: 'setup' })
      setSharedSetupStatus('saved')
    } catch (error) {
      setSharedSetupStatus(error instanceof Error && error.message === 'conflict' ? 'conflict' : 'failed')
    } finally {
      savingSetup.current = false
    }
  }

  async function resetSetup() {
    if (savingSetup.current) return
    if (canShareSetup) {
      savingSetup.current = true
      setSharedSetupStatus('saving')
      try {
        sharedSetup.current = await readSharedSetup()
      } catch {
        setSharedSetupStatus('failed')
        return
      } finally {
        savingSetup.current = false
      }
    }
    const current = snapshot.current
    const shared = sharedSetup.current
    stopRun()
    activeWeather.current?.abort()
    setWeatherLoading(false)
    setBoostBaselineKWh(null)
    setSimulationError(false)
    setSharedSetupStatus('idle')
    update({ ...createSession(shared?.config ?? structuredClone(defaultConfig), Date.now(), current.preferences, !shared?.config),
      onboarded: Boolean(shared?.config), setupMode: shared?.config ? 'setup' : undefined,
      adminRevision: shared?.config ? shared.revision : undefined, calibrations: current.calibrations })
    location.hash = 'home'
  }

  function finishOnboarding(demo: boolean) {
    const current = snapshot.current
    const configured = demo ? structuredClone(defaultConfig) : structuredClone(current.config)
    if (configured.household.windows[0]?.targetC === undefined && configured.household.windows[0]) {
      configured.household.windows[0].targetC = 55
    }
    if (!demo) {
      configured.household.people = 0
      configured.tariff.baseSource = 'illustrative'
    }
    const initial = createSession(configured, Date.now(), current.preferences, demo)
    update({ ...initial, onboarded: true, setupMode: demo ? 'demo' : 'setup', adminRevision: undefined })
    if (demo) void roll(initial.state.at, true)
    else void saveSharedSetup()
  }

  function reset() {
    stopRun()
    const current = snapshot.current
    const resetState = createInitialState(current.config, current.startAt)
    update({
      state: { ...resetState, tank: applyTankTemperatures(current.config, current.baselineState.tank) },
      urgentL: 0, pendingDrawL: 0, forecast: current.baselineForecast,
    })
    setBoostBaselineKWh(null)
  }

  function selectPreset(id: string) {
    if (!presetIds.includes(id as PresetId)) return
    stopRun()
    activeWeather.current?.abort()
    setWeatherLoading(false)
    const current = snapshot.current
    const presetConfig = current.presetId ? current.baselineConfig : current.config
    const baseForecast = getDemoForecast(defaultWeatherRequest(presetConfig), current.state.at)
    const baseState = createInitialState(presetConfig, startOfDay(current.state.at, presetConfig.location.timeZone))
    const scenario = applyPreset(id as PresetId, presetConfig, baseState, baseForecast)
    update({
      ...scenario, presetId: id, startAt: scenario.state.at, baselineState: scenario.state,
      baselineConfig: presetConfig, baselineForecast: scenario.forecast, urgentL: 0, pendingDrawL: 0, weatherOverride: null,
    })
    setBoostBaselineKWh(null)
  }

  function clearPreset() {
    const current = snapshot.current
    if (!current.presetId) return
    stopRun()
    update({
      ...createSession(current.baselineConfig, current.state.at, current.preferences, false),
      onboarded: true, history: current.history, historyThrough: current.historyThrough, samples: current.samples, speed: current.speed,
    })
    setBoostBaselineKWh(null)
  }

  async function roll(target: number, rewind = false) {
    const current = snapshot.current
    if (activeRun.current || !Number.isFinite(target)) return
    const seed = rewind
      ? { ...createInitialState(current.config, current.startAt), tank: applyTankTemperatures(current.config, current.baselineState.tank) }
      : current.state
    const controller = new AbortController()
    activeRun.current = controller
    setBusy(true)
    setSimulationError(false)
    try {
      const close = Math.max(seed.at, Math.floor(target / STEP_MS) * STEP_MS)
      const recentForecast = rewind ? current.baselineForecast : current.forecast
      const runForecast = covers(recentForecast, close) || current.presetId
        ? recentForecast : getDemoForecast(defaultWeatherRequest(current.config), seed.at)
      const result = await runTask<Rollout>({
        kind: 'advance', config: thermalConfig(current), state: seed, forecast: runForecast,
        presetId: current.presetId as PresetId | null, weatherOverride: current.weatherOverride,
        target: close, urgentL: rewind ? 0 : current.urgentL, extraDemandL: rewind ? 0 : current.pendingDrawL,
        plan: !rewind && !planning && runForecast === saved.forecast && current.state === saved.state ? plan : undefined,
      }, controller.signal)
      if (controller.signal.aborted) return
      const samples = [...current.samples, ...result.samples].slice(-2880)
      const liveUpdated = snapshot.current.forecast !== current.forecast
      const revised = result.forecast.models.join() !== runForecast.models.join()
      update({
        state: result.state, forecast: liveUpdated ? snapshot.current.forecast : revised ? result.forecast : runForecast,
        ...retainHistory(current, result), samples, pendingDrawL: 0, urgentL: result.urgentL,
      })
      if (result.state.at !== current.state.at) setBoostBaselineKWh(null)
    } catch {
      if (!controller.signal.aborted) {
        setSimulationError(true)
        setPlaying(false)
      }
    } finally {
      if (activeRun.current === controller) {
        activeRun.current = null
        setBusy(false)
      }
    }
  }

  const rollRef = useRef(roll)
  rollRef.current = roll
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => { void rollRef.current(snapshot.current.state.at + STEP_MS) }, STEP_MS / saved.speed)
    return () => window.clearInterval(timer)
  }, [playing, saved.speed])

  function setTank(upperC: number, lowerC: number) {
    stopRun()
    const current = snapshot.current
    update({ state: { ...current.state, tank: applyTankTemperatures(current.config, { upperC, lowerC }), last: null } })
  }

  function setWeatherOverride(value: WeatherOverride | null) {
    stopRun()
    update({ weatherOverride: value, state: { ...snapshot.current.state, last: null } })
  }

  function compare() {
    const current = snapshot.current
    const baseline = { ...createInitialState(current.config, current.startAt), tank: applyTankTemperatures(current.config, current.baselineState.tank) }
    return runTask<ComparisonResult[]>({
      kind: 'compare', config: thermalConfig(current), state: baseline,
      forecast: current.baselineForecast, presetId: current.presetId as PresetId | null, weatherOverride: current.weatherOverride,
    })
  }

  async function importObservations(text: string, quality: 'simulated' | 'imported') {
    const current = snapshot.current
    const installation = installationKey(current.config)
    const previous = current.calibrations?.[installation]
    const learned = await runTask<CalibrationState>({
      kind: 'calibrate', config: current.config, calibration: previous ?? createCalibration(current.config), text, quality,
    })
    const latest = snapshot.current
    if (latest.calibrations?.[installation] !== previous || installationKey(latest.config) !== installation) {
      throw new Error('The active installation changed during replay')
    }
    stopRun()
    update({ calibrations: { ...latest.calibrations, [installation]: learned } })
  }

  function resetLearning() {
    const current = snapshot.current
    const calibrations = { ...current.calibrations }
    const key = installationKey(current.config)
    if (calibrations[key]?.streams.measured?.through) calibrations[key] = clearCalibration(calibrations[key])
    else delete calibrations[key]
    stopRun()
    update({ calibrations })
  }

  return {
    ...saved.preferences, config, state, plan, planning, forecast, busy, playing, weatherLoading, hydrated,
    weatherOverride: saved.weatherOverride, history: saved.history, historyThrough: saved.historyThrough,
    samples: saved.samples, calibration, speed: saved.speed, presetId: saved.presetId,
    simulationStartAt: saved.startAt, pendingDrawL, urgentL, boostBaselineKWh, onboarded: saved.onboarded, storageError, simulationError,
    canShareSetup, sharedSetupStatus, canResetSetup: saved.setupMode !== 'setup' || Boolean(saved.presetId),
    liveHousehold: saved.setupMode === 'setup' && !saved.presetId &&
      (monitored || canShareSetup || Boolean(saved.adminRevision)),
    canSaveSharedSetup: saved.setupMode !== 'demo' && !saved.presetId,
    saveSharedSetup: () => { void saveSharedSetup() }, resetSetup: () => { void resetSetup() },
    setPreferences: (preferences: Partial<Preferences>) => update({ preferences: { ...snapshot.current.preferences, ...preferences } }),
    setConfig, finishOnboarding, compare, setTank, setWeatherOverride, importObservations, resetLearning,
    refreshWeather: () => {
      if (snapshot.current.presetId) clearPreset()
      void loadWeather(true)
    },
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    step: () => { void roll(snapshot.current.state.at + STEP_MS) },
    restart: reset,
    applyPreset: selectPreset,
    clearPreset,
    jumpTo: (at: number) => {
      setPlaying(false)
      void roll(at, at < snapshot.current.state.at)
    },
    completeDay: () => {
      setPlaying(false)
      const current = snapshot.current
      void roll(endOfDay(current.state.at, current.config.location.timeZone))
    },
    setSpeed: (speed: Speed) => update({ speed }),
    addDraw: (liters: number) => {
      if (!Number.isFinite(liters) || liters <= 0) return
      stopRun()
      update({ pendingDrawL: snapshot.current.pendingDrawL + liters })
    },
    requestBoost: () => {
      stopRun()
      if (snapshot.current.urgentL === 0) setBoostBaselineKWh(planning ? null : plan.electricityKWh)
      update({ urgentL: mixedShowerL(snapshot.current.config) })
    },
    cancelBoost: () => {
      stopRun()
      setBoostBaselineKWh(null)
      update({ urgentL: 0 })
    },
  }
}

import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false, watch: null },
  appType: 'custom',
})

try {
  const {
    addMetrics, applyPreset, advance, blankMetrics, calculatePlan, createInitialState, defaultConfig, endOfDay,
    presetDemandL, presetIds, revisedPresetForecast, storedThermalKWh,
  } = await server.ssrLoadModule('/src/core/index.ts')
  const referenceDate = Date.UTC(2026, 0, 15, 12)
  const args = process.argv.slice(2)
  const selected = args.filter((arg) => !arg.startsWith('--'))
  const benchmarkCases = [
    'sunnyWinter', 'changingForecast', 'splitWindows', 'backToBackDraws', 'humidFrost', 'priceSpike',
    'solarUncertainty', 'lateCloudBreak', 'lateRecovery',
  ]
  const scenarios = selected.length ? selected : args.includes('--all') ? presetIds : benchmarkCases
  const seed = structuredClone(defaultConfig)
  seed.household.people = 2
  seed.household.windows[0].targetC = 55
  const initialState = createInitialState(seed, referenceDate)
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

  // Warm up the runtime using the same model with a separate forecast day.
  const warmup = applyPreset('sunnyWinter', seed, createInitialState(seed, referenceDate - 86_400_000))
  for (let iteration = 0; iteration < 4; iteration += 1) {
    calculatePlan(warmup.config, warmup.state, warmup.forecast, { horizonHours: 24, alternatives: false })
  }

  const results = scenarios.map((id) => {
    if (!presetIds.includes(id)) throw new Error(`Unknown scenario ${id}`)
    const { config, state: initial, forecast: original } = applyPreset(id, seed, initialState)
    const until = endOfDay(initial.at, config.location.timeZone)
    const timings = []
    let state = initial
    let forecast = original
    let metrics = blankMetrics()
    let incumbent
    while (state.at < until) {
      forecast = revisedPresetForecast(id, forecast, state.at)
      const extraDemandL = presetDemandL(id, config, state.at)
      const start = performance.now()
      const plan = calculatePlan(config, state, forecast, { horizonHours: 24, alternatives: false, extraDemandL, incumbent })
      timings.push(performance.now() - start)
      state = advance(config, state, forecast, plan.steps[0].action, { extraDemandL })
      metrics = addMetrics(metrics, state.last)
      incumbent = plan.steps.slice(1).map(({ action }) => action)
    }
    return {
      id, electricityKWh: metrics.electricityKWh, resistanceKWh: metrics.resistanceElectricityKWh,
      costEUR: metrics.costEUR, unmetL: metrics.unmetL, requestedL: metrics.requestedL,
      checkpoints: metrics.temperatureService?.checkpoints ?? 0,
      missedCheckpoints: (metrics.temperatureService?.checkpoints ?? 0) - (metrics.temperatureService?.compliantCheckpoints ?? 0),
      degreeHoursOutsideTarget: (metrics.temperatureService?.belowDegreeHours ?? 0) + (metrics.temperatureService?.aboveDegreeHours ?? 0),
      endStoredKWh: storedThermalKWh(config, state.tank), medianPlanMs: median(timings),
      totalPlanMs: timings.reduce((sum, duration) => sum + duration, 0), steps: timings.length,
    }
  })

  if (args.includes('--json')) console.log(JSON.stringify(results, null, 2))
  else console.table(results.map((result) => Object.fromEntries(
    Object.entries(result).map(([field, value]) => [field, typeof value === 'number' ? +value.toFixed(2) : value]),
  )))
} finally {
  await server.close()
}

import { clamp, WATER_KWH_PER_L_K } from '../core/config'
import { extractHotWater, heatLayer, heatPumpThermal, solarCalibrationFeatures, solarThermal, storedThermalKWh, transferHeat } from '../core/physics'
import type { Config, HeatPumpObservationRange, SolarObservationRange, TankState, WeatherHour } from '../core/types'
import { normalizeObservation } from './observations'
import type { Observation, ObservationSource } from './observations'

export { parseObservationFile, type Observation, type ObservationSource } from './observations'

type Vector = [number, number, number]
const PARAMETERS = ['output', 'cop', 'sensorRecovery', 'loss', 'solar', 'solarWeather', 'solarSensor', 'resistance', 'recovery', 'startup'] as const
type Parameter = typeof PARAMETERS[number]
type LayerObservation = Observation & { lowerStartC: number; lowerEndC: number }
const HOUR_MS = 3_600_000
const MIN_SPAN_MS = 24 * HOUR_MS
const MIN_SAMPLES = 8
const MIN_ACTIVE_HOURS = 1.5
const FIRST_DAY_COVERAGE_HOURS = 12
const FIRST_DAY_CHECKS = 4

interface Regression {
  count: number
  hours: number
  firstAt: number
  lastAt: number
  xx: [Vector, Vector, Vector]
  xy: Vector
  validation?: { count: number; baselineError: number; fittedError: number }
  range?: HeatPumpObservationRange
  solarRange?: SolarObservationRange
}

interface CalibrationTrack {
  through: number
  accepted: number
  rejected: number
  predictions: number
  baselineAbsoluteErrorC: number
  adaptiveAbsoluteErrorC: number
  fits: Partial<Record<Parameter, Regression>>
  firstAt?: number
  loggedHours?: number
  warmup?: { at: number; upperC: number }
  solarWarmup?: { at: number; upperC: number }
}

export interface CalibrationState {
  version: 1
  installationKey: string
  modelKey: string | null
  streams: Partial<Record<ObservationSource, CalibrationTrack>>
}

interface FitPoint {
  parameter: Parameter
  features: Vector
  ratio: number
  hours: number
  condition?: { outdoorC: number; waterC: number }
  solarCondition?: { irradiance: number; deltaC: number }
}

const parameterBounds: Record<Parameter, [number, number]> = {
  output: [.6, 1.2], cop: [.65, 1.2], sensorRecovery: [.7, 1], loss: [.6, 1.6], solar: [.65, 1.3],
  solarWeather: [.2, 1.5], solarSensor: [.2, 1],
  resistance: [.6, 1], recovery: [.65, 1.35], startup: [.65, 1.12],
}

export function installationKey(config: Config, modelKey?: string | null) {
  return JSON.stringify([
    // Intervals skipped while solar is off must be replayable after enabling it.
    config.tank.capacityL, config.tank.upperFraction, config.solar.type, config.solar.enabled ? config.solar.areaM2 : null,
    config.solar.tiltDeg, config.solar.azimuthDeg, config.resistance.powerKW,
    modelKey ?? config.heatPump.profile?.id ?? config.heatPump.modelReference?.trim().toLowerCase()
      ?? [config.heatPump.nominalInputKW, config.heatPump.nominalOutputKW, config.heatPump.maxOutputKW],
  ])
}

export function createCalibration(config: Config, modelKey?: string | null): CalibrationState {
  return { version: 1, installationKey: installationKey(config, modelKey), modelKey: modelKey ?? null, streams: {} }
}

function emptyTrack(): CalibrationTrack {
  return { through: 0, accepted: 0, rejected: 0, predictions: 0, baselineAbsoluteErrorC: 0, adaptiveAbsoluteErrorC: 0, fits: {} }
}

function firstDayCovered(track: CalibrationTrack) {
  return track.firstAt !== undefined && track.through - track.firstAt >= MIN_SPAN_MS
    && (track.loggedHours ?? 0) >= FIRST_DAY_COVERAGE_HOURS
}

function operatingFit(track: CalibrationTrack, parameter: Parameter) {
  const regression = track.fits[parameter]
  if (!regression || regression.count < MIN_SAMPLES || regression.hours < MIN_ACTIVE_HOURS) return undefined
  const validation = regression.validation
  const verified = validation && validation.count >= FIRST_DAY_CHECKS
    && validation.fittedError <= validation.baselineError * .85 && validation.baselineError >= .025 * validation.count
  if ((parameter === 'sensorRecovery' || parameter === 'solarWeather' || parameter === 'solarSensor') && !verified) return undefined
  if (regression.lastAt - regression.firstAt >= MIN_SPAN_MS) return 'established'
  if (firstDayCovered(track) && verified) return 'firstDay'
  return undefined
}

function isValidated(track: CalibrationTrack) {
  return track.predictions < MIN_SAMPLES || track.adaptiveAbsoluteErrorC <= track.baselineAbsoluteErrorC * 1.15 + .1 * track.predictions
}

/** Ridge fit around a unit multiplier. The slope prior protects sparse operating regions. */
function coefficients(parameter: Parameter, regression?: Regression): Vector {
  if (!regression) return [1, 0, 0]
  const solar = parameter === 'solarWeather' || parameter === 'solarSensor'
  const regularization = solar ? [4, 8, 8] : [4, 24, 24]
  const normal = regression.xx.map((row, index) => [
    ...row.map((value, column) => value + (index === column ? regularization[index] : 0)),
    regression.xy[index] + (index === 0 ? regularization[0] : 0),
  ])
  for (let index = 0; index < 3; index += 1) {
    const diagonal = normal[index][index]
    for (let column = index; column < 4; column += 1) normal[index][column] /= diagonal
    for (let row = 0; row < 3; row += 1) {
      if (row === index) continue
      const multiple = normal[row][index]
      for (let column = index; column < 4; column += 1) normal[row][column] -= multiple * normal[index][column]
    }
  }
  const maxSlope = solar ? .5 : .15
  return [clamp(normal[0][3], ...parameterBounds[parameter]), clamp(normal[1][3], -maxSlope, maxSlope), clamp(normal[2][3], -maxSlope, maxSlope)]
}

function addPoint(track: CalibrationTrack, point: FitPoint, observation: Observation) {
  const { parameter, features, ratio, hours, condition, solarCondition } = point
  const regression = track.fits[parameter] ?? {
    count: 0, hours: 0, firstAt: observation.startAt, lastAt: observation.endAt,
    xx: [[0, 0, 0], [0, 0, 0], [0, 0, 0]], xy: [0, 0, 0],
  }
  // Winsorize plausible outliers, rather than allowing a single faulty sample to dominate.
  const bounded = clamp(ratio, ...parameterBounds[parameter])
  // Hold out each new observation until it has scored the fit from earlier intervals.
  if (regression.count >= MIN_SAMPLES - FIRST_DAY_CHECKS) {
    const prediction = coefficients(parameter, regression).reduce((sum, value, index) => sum + value * features[index], 0)
    const validation = regression.validation ?? { count: 0, baselineError: 0, fittedError: 0 }
    validation.count += 1
    validation.baselineError += Math.abs(1 - ratio)
    validation.fittedError += Math.abs(clamp(prediction, ...parameterBounds[parameter]) - ratio)
    regression.validation = validation
  }
  if (condition || parameter === 'output' || parameter === 'cop') {
    const outdoorC = condition?.outdoorC ?? 7 + features[1] * 20
    const waterC = condition?.waterC ?? 45 + features[2] * 20
    const range = regression.range ?? { minOutdoorC: outdoorC, maxOutdoorC: outdoorC, minWaterC: waterC, maxWaterC: waterC }
    range.minOutdoorC = Math.min(range.minOutdoorC, outdoorC)
    range.maxOutdoorC = Math.max(range.maxOutdoorC, outdoorC)
    range.minWaterC = Math.min(range.minWaterC, waterC)
    range.maxWaterC = Math.max(range.maxWaterC, waterC)
    regression.range = range
  }
  if (solarCondition) {
    const { irradiance, deltaC } = solarCondition
    const range = regression.solarRange
    regression.solarRange = range ? {
      minIrradiance: Math.min(range.minIrradiance, irradiance), maxIrradiance: Math.max(range.maxIrradiance, irradiance),
      minDeltaC: Math.min(range.minDeltaC, deltaC), maxDeltaC: Math.max(range.maxDeltaC, deltaC),
    } : { minIrradiance: irradiance, maxIrradiance: irradiance, minDeltaC: deltaC, maxDeltaC: deltaC }
  }
  const weight = Math.min(1, hours / .25)
  for (let i = 0; i < 3; i += 1) {
    regression.xy[i] += features[i] * bounded * weight
    for (let j = 0; j < 3; j += 1) regression.xx[i][j] += features[i] * features[j] * weight
  }
  regression.count += 1
  regression.hours += hours
  regression.lastAt = observation.endAt
  track.fits[parameter] = regression
}

function hasLayers(observation: Observation): observation is LayerObservation {
  return observation.lowerStartC !== undefined && observation.lowerEndC !== undefined
}

function tankStart(observation: LayerObservation): TankState {
  return { upperC: observation.upperStartC, lowerC: observation.lowerStartC }
}

function condition(observation: Observation): WeatherHour {
  return {
    at: observation.startAt, temperatureC: observation.outdoorC, cloudCoverPct: 0,
    directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: observation.tiltedWm2,
    windKmh: 0, humidityPct: observation.humidityPct ?? 65,
  }
}

function observeIntervals(config: Config, observation: LayerObservation) {
  const start = tankStart(observation)
  const hours = (observation.endAt - observation.startAt) / HOUR_MS
  const tank = { ...config.tank, roomC: observation.roomC ?? config.tank.roomC }
  const weather = condition(observation)
  const ambient = transferHeat(tank, start, hours)
  const solar = solarThermal(config.solar, ambient.tank, weather).powerKW * hours
  const solarStored = heatLayer(tank, ambient.tank, 'lowerC', solar)
  const starting = observation.heatPumpStarts === true
  const pump = heatPumpThermal(config.heatPump, solarStored.tank.lowerC, weather, starting)
  const pumpStored = heatLayer(tank, solarStored.tank, 'lowerC', pump.powerKW * observation.heatPumpMinutes / 60, config.heatPump.maxWaterC)
  const resistance = Math.max(0, config.resistance.powerKW * (config.resistance.thermalRetention ?? 1)) * observation.resistanceMinutes / 60
  const resistanceStored = heatLayer(tank, pumpStored.tank, 'upperC', resistance)
  const draw = extractHotWater(config, resistanceStored.tank, observation.drawL)
  return { start, hours, ambient, solar, pump, draw, pumpStart: solarStored.tank.lowerC, starting }
}

function identifySolar(config: Config, observation: Observation, track: CalibrationTrack): FitPoint[] {
  const previous = track.solarWarmup
  track.solarWarmup = undefined
  if (!config.solar.enabled || observation.drawL || observation.heatPumpMinutes || observation.resistanceMinutes) return []
  const weather = condition(observation)
  const irradiance = weather.tiltedWm2 * clamp(config.solar.shading, 0, 1)
  const hours = (observation.endAt - observation.startAt) / HOUR_MS
  const maxC = config.tank.maxC - 3
  if (irradiance < 120 || Math.max(observation.upperStartC, observation.upperEndC,
    observation.lowerStartC ?? 0, observation.lowerEndC ?? 0) >= maxC) return []

  const lossFactor = operatingFit(track, 'loss') ? coefficients('loss', track.fits.loss)[0] : 1
  const tank = { ...config.tank, roomC: observation.roomC ?? config.tank.roomC, insulationWK: config.tank.insulationWK * lossFactor }
  const start = { upperC: observation.upperStartC, lowerC: observation.lowerStartC ?? observation.upperStartC }
  const passive = transferHeat(tank, start, hours).tank
  const expected = solarThermal(config.solar, passive, weather).powerKW * hours
  if (expected < .06) return []

  let actual: number
  let parameter: 'solarWeather' | 'solarSensor'
  if (hasLayers(observation)) {
    const end = { upperC: observation.upperEndC, lowerC: observation.lowerEndC }
    actual = storedThermalKWh(config, end) - storedThermalKWh(config, passive)
    if (actual < -.025) return []
    parameter = 'solarWeather'
  } else {
    // A single upper sensor can constrain effective warm-up only after a sustained rise.
    const rise = observation.upperEndC - observation.upperStartC
    if (rise < Math.max(.15, .35 * hours)) return []
    track.solarWarmup = { at: observation.endAt, upperC: observation.upperEndC }
    if (previous?.at !== observation.startAt || Math.abs(previous.upperC - observation.upperStartC) > .3) return []
    actual = (observation.upperEndC - passive.upperC) * tank.capacityL * WATER_KWH_PER_L_K
    parameter = 'solarSensor'
  }
  const ratio = Math.max(0, actual) / expected
  // Large unexplained gains often indicate an unlogged source or sensor movement.
  if (ratio > 2.2) return []
  const deltaC = Math.max(0, passive.lowerC + 4 - weather.temperatureC)
  return [{ parameter, ratio, hours, features: solarCalibrationFeatures(irradiance, deltaC), solarCondition: { irradiance, deltaC } }]
}

function identify(config: Config, observation: LayerObservation, detail: ReturnType<typeof observeIntervals>): FitPoint[] {
  const { ambient, hours, solar, pump, draw, pumpStart, starting } = detail
  const startStored = storedThermalKWh(config, detail.start)
  const end = { upperC: observation.upperEndC, lowerC: observation.lowerEndC }
  const ambientKWh = ambient.ambientGainKWh - ambient.lossKWh
  const observedHeatKWh = storedThermalKWh(config, end) - startStored
  const adjustedHeatKWh = observedHeatKWh - ambientKWh
  const heating = observation.heatPumpMinutes + observation.resistanceMinutes > 0
  const coilClipped = Math.max(end.upperC, end.lowerC) > config.tank.maxC - 3
  const pumpClipped = end.lowerC > config.heatPump.maxWaterC - 3
  const only = (parameter: Parameter, actual: number, baseline: number, activeHours = hours, features: Vector = [1, 0, 0]): FitPoint[] => {
    const ratio = actual / baseline
    if (Math.abs(baseline) < .02 || !Number.isFinite(ratio) || ratio < .3 || ratio > 2.2) return []
    return [{ parameter, features, ratio, hours: activeHours }]
  }
  // Simultaneous sources, capped tanks, and draws during heating are not identifiable from bulk temperatures.
  if (!heating && solar < .02) {
    if (config.solar.enabled && observation.tiltedWm2 * clamp(config.solar.shading, 0, 1) >= 120) return []
    if (observation.drawL > 0) return only('recovery', -adjustedHeatKWh, draw.thermalDeliveredKWh)
    if (Math.abs((observation.upperStartC + observation.lowerStartC) / 2 - (observation.roomC ?? config.tank.roomC)) < 8) return []
    return only('loss', observedHeatKWh, ambientKWh)
  }
  if (coilClipped || observation.drawL > 0) return []
  if (solar >= .02) return []
  if (observation.heatPumpMinutes > 0 && observation.resistanceMinutes === 0 && !pumpClipped) {
    if (observation.humidityPct === undefined && observation.outdoorC >= -6 && observation.outdoorC <= 6) return []
    const activeHours = observation.heatPumpMinutes / 60
    const expectedHeat = pump.powerKW * activeHours
    const features: Vector = [
      1, clamp((observation.outdoorC - 7) / 20, -1.5, 1.5),
      clamp((Math.min(config.heatPump.maxWaterC, pumpStart + 7) - 45) / 20, -1.5, 1.5),
    ]
    const output = starting ? only('startup', adjustedHeatKWh, expectedHeat, activeHours)
      : only('output', adjustedHeatKWh, expectedHeat, activeHours, features)
    const metered = observation.heatPumpElectricityKWh
    const cop = !starting && metered !== undefined && metered >= .01
      ? only('cop', adjustedHeatKWh / metered, pump.cop, activeHours, features) : []
    return [...output, ...cop]
  }
  if (observation.resistanceMinutes > 0 && observation.heatPumpMinutes === 0 && observation.resistanceElectricityKWh !== undefined) {
    return only('resistance', adjustedHeatKWh, observation.resistanceElectricityKWh, observation.resistanceMinutes / 60)
  }
  return []
}

function identifySensorRecovery(config: Config, observation: Observation, track: CalibrationTrack): FitPoint[] {
  const previous = track.warmup
  track.warmup = undefined
  const hours = (observation.endAt - observation.startAt) / HOUR_MS
  const weather = condition(observation)
  const rise = observation.upperEndC - observation.upperStartC
  const maxWaterC = Math.min(config.tank.maxC, config.heatPump.maxWaterC, config.heatPump.profile?.specs.maxWaterC?.value ?? Infinity)
  const unknownDefrost = observation.humidityPct === undefined && weather.temperatureC >= -6 && weather.temperatureC <= 6
  if (observation.drawL || observation.resistanceMinutes || observation.heatPumpStarts || unknownDefrost
    || (config.solar.enabled && weather.tiltedWm2 > 10) || observation.heatPumpMinutes < hours * 60 * .95
    || observation.upperEndC > maxWaterC - 3 || rise < Math.max(.15, .5 * hours)) return []
  track.warmup = { at: observation.endAt, upperC: observation.upperEndC }
  if (previous?.at !== observation.startAt || Math.abs(previous.upperC - observation.upperStartC) > .3) return []

  // The upper sensor must already be rising in a sustained, isolated heating run.
  // Use that observed response as a conservative recovery rate, with no inference about COP.
  const uniform = { upperC: observation.upperStartC, lowerC: observation.upperStartC }
  const passive = transferHeat({ ...config.tank, roomC: observation.roomC ?? config.tank.roomC }, uniform, hours).tank
  const pump = heatPumpThermal(config.heatPump, passive.lowerC, weather)
  const heat = (observation.upperEndC - passive.upperC) * config.tank.capacityL * WATER_KWH_PER_L_K
  const expected = pump.powerKW * observation.heatPumpMinutes / 60
  const ratio = heat / expected
  if (expected < .02 || !Number.isFinite(ratio) || ratio < .3 || ratio > 2.2) return []
  return [{ parameter: 'sensorRecovery', ratio, hours, features: [1, 0, 0], condition: {
    outdoorC: weather.temperatureC, waterC: Math.min(maxWaterC, passive.lowerC + 7),
  } }]
}

function adjustedConfig(config: Config, track: CalibrationTrack): Config {
  if (!isValidated(track)) return config
  const fitted = (parameter: Parameter) => {
    const regression = track.fits[parameter]
    const status = operatingFit(track, parameter)
    if (!status) return undefined
    const [factor, outdoor, water] = coefficients(parameter, regression)
    return { factor, outdoor, water, range: status === 'firstDay' || parameter === 'sensorRecovery' ? regression?.range : undefined }
  }
  const output = fitted('output') ?? fitted('sensorRecovery')
  const cop = fitted('cop')
  const loss = fitted('loss')?.factor
  const solar = fitted('solar')?.factor
  const solarParameter = operatingFit(track, 'solarWeather') ? 'solarWeather' : 'solarSensor'
  const solarFit = fitted(solarParameter)
  const solarRange = track.fits[solarParameter]?.solarRange
  const retention = fitted('resistance')?.factor
  const startup = fitted('startup')?.factor
  if ([output, cop, loss, solar, solarFit, retention, startup].every((value) => value === undefined)) return config
  const currentCalibration = config.heatPump.calibration
  return {
    ...config,
    tank: loss === undefined ? config.tank : { ...config.tank, insulationWK: config.tank.insulationWK * loss },
    solar: solarFit && solarRange ? {
      ...config.solar, calibration: {
        factor: solarFit.factor, irradianceSlope: solarFit.outdoor, temperatureSlope: solarFit.water,
        range: solarRange, maximumFactor: parameterBounds[solarParameter][1],
      },
    } : solar === undefined ? config.solar : {
      ...config.solar, eta0: Math.min(.98, config.solar.eta0 * solar), a1: config.solar.a1 * solar, a2: config.solar.a2 * solar,
    },
    heatPump: output === undefined && cop === undefined && startup === undefined ? config.heatPump : {
      ...config.heatPump, startupFactor: startup === undefined ? config.heatPump.startupFactor : Math.min(1, config.heatPump.startupFactor * startup),
      calibration: output === undefined && cop === undefined ? currentCalibration : {
        outputMultiplier: output?.factor ?? currentCalibration?.outputMultiplier ?? 1,
        copMultiplier: cop?.factor ?? currentCalibration?.copMultiplier ?? 1,
        outdoorSlope: output?.outdoor ?? currentCalibration?.outdoorSlope,
        waterSlope: output?.water ?? currentCalibration?.waterSlope,
        outputRange: output ? output.range : currentCalibration?.outputRange,
        copRange: cop ? cop.range : currentCalibration?.copRange,
        uncertaintyMultiplier: output?.range || cop?.range ? 1
          : 1 - .25 * Math.min(1, Math.min(track.fits.output?.count ?? 0, track.fits.cop?.count ?? 0) / 80),
      },
    },
    resistance: retention === undefined ? config.resistance : { ...config.resistance, thermalRetention: config.resistance.thermalRetention ?? retention },
  }
}

export function calibrateReplay(config: Config, state: CalibrationState, observations: readonly Observation[], source: ObservationSource): CalibrationState {
  if (state.installationKey !== installationKey(config, state.modelKey)) return state
  const next = structuredClone(state)
  const track = next.streams[source] ?? emptyTrack()
  for (const raw of [...observations].sort((a, b) => a.startAt - b.startAt)) {
    let observation: Observation
    try { observation = normalizeObservation({ ...raw }) }
    catch { track.rejected += 1; continue }
    if (observation.endAt <= track.through) continue
    if (observation.startAt < track.through || observation.upperStartC > config.tank.maxC + 3 || observation.upperEndC > config.tank.maxC + 3) {
      track.rejected += 1
      continue
    }
    const solarEvidence = identifySolar(config, observation, track)
    let evidence: FitPoint[]
    if (hasLayers(observation)) {
      // Validate each interval using only parameters that were available before this observation.
      const baseline = observeIntervals(config, observation)
      const adapted = observeIntervals(adjustedConfig(config, track), observation)
      track.predictions += 1
      track.baselineAbsoluteErrorC += Math.abs(baseline.draw.tank.upperC - observation.upperEndC)
      track.adaptiveAbsoluteErrorC += Math.abs(adapted.draw.tank.upperC - observation.upperEndC)
      track.warmup = undefined
      evidence = identify(config, observation, baseline)
    } else {
      evidence = identifySensorRecovery(config, observation, track)
    }
    evidence.push(...solarEvidence)
    if (evidence.length) {
      track.accepted += 1
      for (const point of evidence) addPoint(track, point, observation)
    } else {
      track.rejected += 1
    }
    track.firstAt ??= observation.startAt
    track.loggedHours = (track.loggedHours ?? 0) + (observation.endAt - observation.startAt) / HOUR_MS
    track.through = observation.endAt
  }
  next.streams[source] = track
  return next
}

export function clearCalibration(state: CalibrationState): CalibrationState {
  const through = state.streams.measured?.through
  return { ...state, streams: through ? { measured: { ...emptyTrack(), through } } : {} }
}

function activeTrack(state?: CalibrationState) {
  const sources: ObservationSource[] = ['measured', 'imported', 'simulated']
  const eligible = sources.find((source) => {
    const track = state?.streams[source]
    return source !== 'simulated' && track && isValidated(track)
      && PARAMETERS.some((parameter) => parameter !== 'recovery' && operatingFit(track, parameter))
  })
  const source = eligible ?? sources.find((candidate) => {
    const track = state?.streams[candidate]
    return track && (track.predictions > 0 || (track.loggedHours ?? 0) > 0)
  }) ?? null
  return { source, track: source ? state?.streams[source] : undefined, eligible: !!eligible }
}

/** Apply only measured or explicitly imported installation data. Synthetic results remain diagnostic. */
export function applyCalibration(config: Config, state?: CalibrationState): Config {
  if (!state || state.installationKey !== installationKey(config, state.modelKey)) return config
  const { track, eligible } = activeTrack(state)
  return track && eligible ? adjustedConfig(config, track) : config
}

export function calibrationSummary(state?: CalibrationState) {
  const { source, track, eligible } = activeTrack(state)
  const hasOutput = track && operatingFit(track, 'output')
  const solarParameter = track && (operatingFit(track, 'solarWeather') ? 'solarWeather'
    : operatingFit(track, 'solarSensor') ? 'solarSensor' : 'solar')
  const parameters = PARAMETERS.map((id) => {
    const regression = track?.fits[id]
    const status = track && operatingFit(track, id)
    const active = eligible && !!status && id !== 'recovery' && !(id === 'sensorRecovery' && hasOutput)
      && !((id === 'solar' || id === 'solarWeather' || id === 'solarSensor') && id !== solarParameter)
    return {
      id, factor: coefficients(id, regression)[0], samples: regression?.count ?? 0,
      active,
      firstDay: active && status === 'firstDay',
    }
  })
  const accepted = track?.accepted ?? 0
  const predictions = track?.predictions ?? 0
  const confidence = source === null ? 'idle' : !eligible ? 'calibrating'
    : parameters.some((parameter) => parameter.firstDay) ? 'low'
    : accepted >= 80 && source === 'measured' ? 'high' : accepted >= 24 ? 'medium' : 'low'
  return {
    source, confidence, eligible, parameters, accepted, rejected: track?.rejected ?? 0,
    loggedHours: track?.loggedHours ?? 0,
    baselineMaeC: predictions && track ? track.baselineAbsoluteErrorC / predictions : null,
    adaptiveMaeC: predictions && track ? track.adaptiveAbsoluteErrorC / predictions : null,
  } as const
}

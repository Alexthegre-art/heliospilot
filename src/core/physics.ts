import { clamp, STEP_HOURS, WATER_KWH_PER_L_K } from './config'
import type { Config, CopPoint, HeatPumpConfig, HeatPumpObservationRange, SolarConfig, TankConfig, TankState, WeatherHour } from './types'
import { profilePerformance } from '../hardware/performance'

const EPS = 1e-8

interface Layers {
  upperL: number
  lowerL: number
}

function layers(config: TankConfig): Layers {
  return { upperL: config.capacityL * config.upperFraction, lowerL: config.capacityL * (1 - config.upperFraction) }
}

export function storedThermalKWh(config: Config, tank: TankState): number {
  const { upperL, lowerL } = layers(config.tank)
  return (upperL * (tank.upperC - config.tank.inletC) + lowerL * (tank.lowerC - config.tank.inletC)) * WATER_KWH_PER_L_K
}

export function solarThermal(config: SolarConfig, tank: TankState, weather: WeatherHour): { powerKW: number; efficiency: number } {
  if (!config.enabled || config.areaM2 <= 0 || weather.tiltedWm2 <= 0) return { powerKW: 0, efficiency: 0 }
  const irradiance = weather.tiltedWm2 * clamp(config.shading, 0, 1)
  if (irradiance <= 0) return { powerKW: 0, efficiency: 0 }
  const deltaC = Math.max(0, tank.lowerC + 4 - weather.temperatureC)
  const usefulWm2 = Math.max(0, config.eta0 * irradiance - config.a1 * deltaC - config.a2 * deltaC ** 2)
  const fit = config.calibration
  let deliveredWm2 = usefulWm2
  if (fit) {
    const { range } = fit
    const outsideSun = Math.max(0, range.minIrradiance - irradiance, irradiance - range.maxIrradiance)
    const outsideDelta = Math.max(0, range.minDeltaC - deltaC, deltaC - range.maxDeltaC)
    const weight = clamp(1 - outsideSun / 250, 0, 1) * clamp(1 - outsideDelta / 15, 0, 1)
    const [, sun, temperature] = solarCalibrationFeatures(irradiance, deltaC)
    const correction = clamp(fit.factor + fit.irradianceSlope * sun + fit.temperatureSlope * temperature, .2, fit.maximumFactor)
    deliveredWm2 = Math.min(irradiance * .98, usefulWm2 * (1 + (correction - 1) * weight))
  } else if (config.observedResponse?.length) {
    const points = config.observedResponse
    const following = points.findIndex(point => point.irradiance >= irradiance)
    const left = points[Math.max(0, following < 0 ? points.length - 1 : following - 1)]
    const right = points[following < 0 ? points.length - 1 : following]
    const mix = left === right ? 0 : (irradiance - left.irradiance) / (right.irradiance - left.irradiance)
    const confidence = clamp(1 - Math.max(0, left.irradiance - irradiance, irradiance - right.irradiance) / 250, 0, 1)
    const factor = clamp(left.factor + (right.factor - left.factor) * mix, .45, 1.2)
    deliveredWm2 = Math.min(irradiance * .98, usefulWm2 * (1 + (factor - 1) * confidence))
  }
  return { powerKW: config.areaM2 * deliveredWm2 / 1000, efficiency: deliveredWm2 / irradiance }
}

export function solarCalibrationFeatures(irradiance: number, deltaC: number): [number, number, number] {
  return [1, clamp((irradiance - 550) / 300, -1.5, 1.5), clamp((deltaC - 30) / 20, -1.5, 1.5)]
}

export function interpolateCOP(curve: CopPoint[], liftC: number): number {
  if (!curve.length) return 1
  if (liftC <= curve[0].liftC) return curve[0].cop
  for (let index = 1; index < curve.length; index += 1) {
    const higher = curve[index]
    if (liftC > higher.liftC) continue
    const lower = curve[index - 1]
    const fraction = (liftC - lower.liftC) / (higher.liftC - lower.liftC)
    return lower.cop + (higher.cop - lower.cop) * fraction
  }
  return curve[curve.length - 1].cop
}

export function estimatedCOP(heatPump: HeatPumpConfig, lowerC: number, weather: WeatherHour, starting = false): number {
  return heatPumpThermal(heatPump, lowerC, weather, starting).cop
}

function observationWeight(range: HeatPumpObservationRange | undefined, outdoorC: number, waterC: number) {
  if (!range) return 1
  const outsideAir = Math.max(0, range.minOutdoorC - outdoorC, outdoorC - range.maxOutdoorC)
  const outsideWater = Math.max(0, range.minWaterC - waterC, waterC - range.maxWaterC)
  return clamp(1 - outsideAir / 8, 0, 1) * clamp(1 - outsideWater / 12, 0, 1)
}

export function heatPumpThermal(config: HeatPumpConfig, lowerC: number, weather: WeatherHour, starting = false, modulation = 1) {
  const outdoorC = weather.temperatureC
  const waterC = Math.min(config.maxWaterC, lowerC + 7)
  const defrost = outdoorC >= -6 && outdoorC <= 6 && weather.humidityPct >= 75
  const profile = config.profile
  const specs = profile?.specs
  const researched = profile ? profilePerformance(profile, outdoorC, waterC) : null
  const calibration = config.calibration
  const copAdjustment = 1 + (clamp(calibration?.copMultiplier ?? 1, .6, 1.2) - 1)
    * observationWeight(calibration?.copRange, outdoorC, waterC)
  const cop = Math.max(1, (researched?.cop ?? interpolateCOP(config.copCurve, waterC - outdoorC))
    * (defrost ? config.defrostFactor : 1) * (starting ? config.startupFactor : 1)
    * copAdjustment)
  const uncertainty = (researched?.uncertainty ?? .35) * clamp(calibration?.uncertaintyMultiplier ?? 1, .75, 1)
  if (!config.enabled || (profile && !researched) || lowerC >= config.maxWaterC - EPS
    || outdoorC < Math.max(config.minOutdoorC, specs?.minOutdoorC?.value ?? -Infinity)
    || outdoorC > Math.min(config.maxOutdoorC, specs?.maxOutdoorC?.value ?? Infinity)) {
    return { powerKW: 0, cop, electricalInputKW: 0, auxiliaryInputKW: 0, uncertainty }
  }
  const outputFactor = calibration ? 1 + (clamp(calibration.outputMultiplier
    + (calibration.outdoorSlope ?? 0) * clamp((outdoorC - 7) / 20, -1.5, 1.5)
    + (calibration.waterSlope ?? 0) * clamp((waterC - 45) / 20, -1.5, 1.5), .6, 1.2) - 1)
    * observationWeight(calibration.outputRange, outdoorC, waterC) : 1
  const outdoorAdjustment = clamp(1 + 0.018 * (outdoorC - 10), 0.5, 1.15)
  const fullOutput = (researched?.outputKW ?? config.nominalOutputKW * outdoorAdjustment) * outputFactor
  const effectiveFraction = specs?.modulation?.value === 'inverter' ? clamp(modulation, 0, 1) : 1
  const requestedKW = Math.min(fullOutput, Math.max(specs?.minOutputKW?.value ?? 0, fullOutput * effectiveFraction))
  const auxiliaryInputKW = specs?.separateAuxInputKW?.value ?? 0
  const fallbackInputCap = profile ? Infinity : config.nominalInputKW * config.maxOutputKW / Math.max(.01, config.nominalOutputKW)
  const maxInputKW = specs?.maxInputKW?.value ?? fallbackInputCap
  const powerKW = Math.max(0, Math.min(config.maxOutputKW, specs?.maxOutputKW?.value ?? Infinity,
    requestedKW * (starting ? config.startupFactor : 1), (maxInputKW - auxiliaryInputKW) * cop))
  const electricalInputKW = powerKW > 0
    ? Math.min(maxInputKW, Math.max(specs?.minInputKW?.value ?? 0, powerKW / cop + auxiliaryInputKW)) : 0
  return { powerKW, cop: electricalInputKW > 0 ? powerKW / electricalInputKW : cop, electricalInputKW, auxiliaryInputKW: powerKW > 0 ? auxiliaryInputKW : 0, uncertainty }
}

function stabilize(config: TankConfig, tank: TankState): TankState {
  if (tank.lowerC <= tank.upperC) return tank
  const uniformC = tank.upperC * config.upperFraction + tank.lowerC * (1 - config.upperFraction)
  return { upperC: uniformC, lowerC: uniformC }
}

export function heatLayer(config: TankConfig, tank: TankState, layer: 'upperC' | 'lowerC', offeredKWh: number, maxC = config.maxC) {
  if (offeredKWh <= EPS) return { tank, acceptedKWh: 0 }
  const { upperL, lowerL } = layers(config)
  const ceiling = Math.min(maxC, config.maxC)
  const volumeL = layer === 'upperC' ? upperL : lowerL
  const layerRoomKWh = (ceiling - tank[layer]) * volumeL * WATER_KWH_PER_L_K
  // Buoyancy distributes bottom heat into both layers once the high layer is reached.
  const topRoomKWh = layer === 'lowerC' ? Math.max(0, ceiling - tank.upperC) * upperL * WATER_KWH_PER_L_K : 0
  const acceptedKWh = Math.min(offeredKWh, Math.max(0, layerRoomKWh + topRoomKWh))
  const heated = { ...tank, [layer]: tank[layer] + acceptedKWh / (volumeL * WATER_KWH_PER_L_K) }
  return { tank: stabilize(config, heated), acceptedKWh }
}

export function transferHeat(config: TankConfig, tank: TankState, hours = STEP_HOURS) {
  const { upperL, lowerL } = layers(config)
  const upperCapacity = upperL * WATER_KWH_PER_L_K
  const lowerCapacity = lowerL * WATER_KWH_PER_L_K
  const attenuation = Math.exp(-config.insulationWK / 1000 * hours / (upperCapacity + lowerCapacity))
  const roomC = clamp(config.roomC, 0, config.maxC)
  const upperC = roomC + (tank.upperC - roomC) * attenuation
  const lowerC = roomC + (tank.lowerC - roomC) * attenuation
  const upperExchangeKWh = (tank.upperC - upperC) * upperCapacity
  const lowerExchangeKWh = (tank.lowerC - lowerC) * lowerCapacity
  const equalization = 1 - Math.exp(-config.mixingWK / 1000 * hours * (1 / upperCapacity + 1 / lowerCapacity))
  const mixKWh = (upperC - lowerC) * equalization / (1 / upperCapacity + 1 / lowerCapacity)
  return {
    tank: { upperC: upperC - mixKWh / upperCapacity, lowerC: lowerC + mixKWh / lowerCapacity },
    lossKWh: Math.max(0, upperExchangeKWh) + Math.max(0, lowerExchangeKWh),
    ambientGainKWh: -Math.min(0, upperExchangeKWh) - Math.min(0, lowerExchangeKWh),
  }
}

/** Temperature after a displacement through two well-mixed layers in series. */
function displace(config: TankConfig, tank: TankState, hotDrawL: number, volumes: Layers): TankState {
  const { upperL, lowerL } = volumes
  const inlet = config.inletC
  const topDecay = Math.exp(-hotDrawL / upperL)
  const bottomDecay = Math.exp(-hotDrawL / lowerL)
  const lowerAboveInlet = tank.lowerC - inlet
  const shift = Math.abs(lowerL - upperL) < 0.001
    ? lowerAboveInlet * topDecay * hotDrawL / upperL
    : lowerAboveInlet * lowerL / (lowerL - upperL) * (bottomDecay - topDecay)
  return { upperC: inlet + (tank.upperC - inlet) * topDecay + shift, lowerC: inlet + lowerAboveInlet * bottomDecay }
}

function extractedDegreeLiters(start: TankState, end: TankState, volumes: Layers): number {
  return (start.upperC - end.upperC) * volumes.upperL + (start.lowerC - end.lowerC) * volumes.lowerL
}

function hotLimit(config: TankConfig, tank: TankState, showerC: number, volumes: Layers): number {
  let low = 0
  let high = config.capacityL * 6
  for (let iteration = 0; iteration < 15; iteration += 1) {
    const mid = (low + high) / 2
    if (displace(config, tank, mid, volumes).upperC >= showerC) low = mid
    else high = mid
  }
  return low
}

export function usableWaterL(config: Config, tank: TankState): number {
  const showerC = config.household.showerC
  if (tank.upperC <= showerC || showerC <= config.tank.inletC) return 0
  const volumes = layers(config.tank)
  const lastHot = displace(config.tank, tank, hotLimit(config.tank, tank, showerC, volumes), volumes)
  return extractedDegreeLiters(tank, lastHot, volumes) / (showerC - config.tank.inletC)
}

export function extractHotWater(config: Config, tank: TankState, requestL: number) {
  if (requestL <= EPS) return { tank, deliveredL: 0, unmetL: 0, thermalDeliveredKWh: 0 }
  const { showerC } = config.household
  const delta = showerC - config.tank.inletC
  if (delta <= 0) return { tank, deliveredL: requestL, unmetL: 0, thermalDeliveredKWh: 0 }
  const volumes = layers(config.tank)
  const fullDraw = displace(config.tank, tank, requestL, volumes)
  let high = requestL
  let low = 0
  if (tank.upperC <= showerC) high = 0
  else if (fullDraw.upperC < showerC) high = hotLimit(config.tank, tank, showerC, volumes)
  let end = displace(config.tank, tank, high, volumes)
  let deliveredL = extractedDegreeLiters(tank, end, volumes) / delta
  if (deliveredL >= requestL) {
    for (let iteration = 0; iteration < 16; iteration += 1) {
      const mid = (low + high) / 2
      if (extractedDegreeLiters(tank, displace(config.tank, tank, mid, volumes), volumes) >= requestL * delta) high = mid
      else low = mid
    }
    end = displace(config.tank, tank, (high + low) / 2, volumes)
    deliveredL = requestL
  } else {
    end = displace(config.tank, end, requestL - deliveredL, volumes)
  }
  return { tank: end, deliveredL, unmetL: requestL - deliveredL, thermalDeliveredKWh: extractedDegreeLiters(tank, end, volumes) * WATER_KWH_PER_L_K }
}

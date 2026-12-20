import { ALL_DAYS, applyTankTemperatures, clamp, createInitialState } from './config'
import { dayKey, localMinute, localTimeOnDay, mixedShowerL, startOfDay } from './time'
import type { Config, SimulationState, WeatherForecast, WeatherHour } from './types'

export const presetIds = [
  'sunnySummer', 'sunnyWinter', 'cloudyWinter', 'eveningDrop', 'demandSpike',
  'missedDeadline', 'changingForecast', 'noSolar', 'cheapTariff', 'cloudyStretch',
  'splitWindows', 'backToBackDraws', 'humidFrost', 'priceSpike', 'solarUncertainty', 'lateCloudBreak', 'lateRecovery',
] as const

export type PresetId = typeof presetIds[number]
export const scenarioPresets = presetIds

interface PresetClimate {
  low: number
  high: number
  clouds: number
  declination: number
  attenuation: number
}

const climates: Record<PresetId, PresetClimate> = {
  sunnySummer: { low: 23, high: 35, clouds: 5, declination: 22, attenuation: 0.86 },
  sunnyWinter: { low: 6, high: 16, clouds: 8, declination: -21, attenuation: 0.84 },
  cloudyWinter: { low: 4, high: 8, clouds: 92, declination: -20, attenuation: 0.25 },
  eveningDrop: { low: 2, high: 22, clouds: 60, declination: -16, attenuation: 0.44 },
  demandSpike: { low: 8, high: 16, clouds: 36, declination: -11, attenuation: 0.65 },
  missedDeadline: { low: -11, high: -4, clouds: 97, declination: -22, attenuation: 0.07 },
  changingForecast: { low: 8, high: 18, clouds: 12, declination: -9, attenuation: 0.80 },
  noSolar: { low: 4, high: 11, clouds: 100, declination: -20, attenuation: 0 },
  cheapTariff: { low: 5, high: 14, clouds: 76, declination: -17, attenuation: 0.30 },
  cloudyStretch: { low: 3, high: 9, clouds: 90, declination: -22, attenuation: 0.15 },
  splitWindows: { low: 8, high: 22, clouds: 55, declination: -12, attenuation: 0.42 },
  backToBackDraws: { low: 9, high: 17, clouds: 75, declination: -16, attenuation: 0.3 },
  humidFrost: { low: -4, high: 5, clouds: 94, declination: -22, attenuation: 0.12 },
  priceSpike: { low: 8, high: 19, clouds: 85, declination: -16, attenuation: 0.22 },
  solarUncertainty: { low: 11, high: 23, clouds: 52, declination: -6, attenuation: 0.44 },
  lateCloudBreak: { low: 9, high: 17, clouds: 91, declination: -9, attenuation: 0.15 },
  lateRecovery: { low: 3, high: 9, clouds: 96, declination: -22, attenuation: 0.08 },
}

function weatherForPreset(id: PresetId, config: Config, at: number): WeatherHour {
  const climate = climates[id]
  const hour = localMinute(at, config.location.timeZone) / 60
  const middayWarmth = (1 + Math.cos((hour - 15) * Math.PI / 12)) / 2
  const rapidDrop = id === 'eveningDrop' ? clamp((hour - 16) / 3, 0, 1) * 10 : 0
  const rad = Math.PI / 180
  const latitude = config.location.latitude * rad
  const declination = climate.declination * rad
  const hourAngle = (hour - 12.5) * 15 * rad
  const vertical = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)
  const east = -Math.cos(declination) * Math.sin(hourAngle)
  const north = Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * Math.cos(declination) * Math.cos(hourAngle)
  const tilt = config.solar.tiltDeg * rad
  const azimuth = config.solar.azimuthDeg * rad
  const incidence = vertical * Math.cos(tilt) + (east * Math.sin(azimuth) + north * Math.cos(azimuth)) * Math.sin(tilt)
  const directNormal = vertical > 0 ? 1050 * climate.attenuation * Math.pow(vertical, 0.25) : 0
  const directWm2 = directNormal * Math.max(0, vertical)
  const diffuseWm2 = Math.max(0, vertical) * 85 * climate.attenuation
  return {
    at, temperatureC: climate.low + (climate.high - climate.low) * middayWarmth - rapidDrop,
    cloudCoverPct: climate.clouds, directWm2, diffuseWm2, shortwaveWm2: directWm2 + diffuseWm2,
    tiltedWm2: directNormal * Math.max(0, incidence) + diffuseWm2 * (1 + Math.cos(tilt)) / 2,
    windKmh: 8 + climate.clouds / 9, humidityPct: id === 'humidFrost' ? 96 : 54 + climate.clouds * 0.35,
  }
}

function scenarioWeather(hour: WeatherHour, delta: number): WeatherHour {
  const factor = 1 + delta / 8
  return { ...hour, temperatureC: hour.temperatureC + delta, directWm2: hour.directWm2 * factor, diffuseWm2: hour.diffuseWm2 * factor, shortwaveWm2: hour.shortwaveWm2 * factor, tiltedWm2: hour.tiltedWm2 * factor }
}

function forecastForPreset(id: PresetId, config: Config, start: number): WeatherForecast {
  const zone = config.location.timeZone
  const anchor = startOfDay(start, zone)
  const hours = Array.from({ length: 193 }, (_, i) => weatherForPreset(id, config, anchor + i * 3_600_000))
  const byDay = new Map<string, WeatherHour[]>()
  for (const hour of hours) {
    const day = dayKey(hour.at, zone)
    const dailyHours = byDay.get(day) ?? []
    dailyHours.push(hour)
    byDay.set(day, dailyHours)
  }
  const days = [...byDay].slice(0, 7).map(([date, dailyHours]) => {
    const sunnyHours = dailyHours.filter((hour) => hour.shortwaveWm2 > 0)
    return { date, sunrise: sunnyHours[0]?.at ?? null, sunset: sunnyHours.at(-1)?.at ?? null }
  })
  const uncertaintyC = id === 'solarUncertainty' ? 4 : 1.5
  return {
    hours, conservative: hours.map((hour) => scenarioWeather(hour, -uncertaintyC)),
    optimistic: hours.map((hour) => scenarioWeather(hour, uncertaintyC)),
    days, sunrise: days[0]?.sunrise ?? null, sunset: days[0]?.sunset ?? null, timeZone: zone,
    source: 'demo', updatedAt: null, models: [], confidence: 'low',
    disagreement: { temperatureC: uncertaintyC * 2, tiltedWm2: Math.max(...hours.map((hour) => hour.tiltedWm2)) * uncertaintyC / 4 },
  }
}

export function applyPreset(id: PresetId, config: Config, state: SimulationState, _forecast?: WeatherForecast) {
  const next = structuredClone(config)
  next.household.guests = 0
  next.household.guestsUntil = null
  next.household.mode = 'home'
  next.household.awayUntil = null
  const start = id === 'missedDeadline' ? '19:30' : id === 'lateRecovery' ? '18:45' : null
  const at = start ? localTimeOnDay(state.at, config.location.timeZone, start) : startOfDay(state.at, config.location.timeZone)
  const initial = createInitialState(next, at)
  if (id === 'missedDeadline') {
    next.household.people = Math.max(7, next.household.people)
    next.heatPump.maxOutputKW = 1.25
    next.resistance.powerKW = 1.5
    initial.tank = applyTankTemperatures(next, { upperC: 29, lowerC: 17 })
  }
  if (id === 'cheapTariff') next.tariff = { baseEURPerKWh: 0.32, bands: [{ id: 'preset-cheap', days: ALL_DAYS, start: '13:00', end: '17:00', rateEURPerKWh: 0.075 }] }
  if (id === 'splitWindows') {
    next.household.windows = [
      { id: 'preset-morning', days: ALL_DAYS, start: '07:00', end: '08:30', targetC: 52 },
      { id: 'preset-evening', days: ALL_DAYS, start: '20:00', end: '22:00', targetC: 55 },
    ]
    next.household.people = 2
    next.tariff = {
      baseEURPerKWh: .26, baseSource: 'illustrative',
      bands: [{ id: 'preset-overnight', days: ALL_DAYS, start: '01:00', end: '05:30', rateEURPerKWh: .1 }],
    }
  }
  if (id === 'backToBackDraws' || id === 'humidFrost' || id === 'priceSpike' || id === 'solarUncertainty'
    || id === 'lateCloudBreak' || id === 'lateRecovery') {
    next.household.windows = [{ id: 'preset-evening', days: ALL_DAYS, start: '20:00', end: '22:00', targetC: 55 }]
    next.household.people = id === 'lateRecovery' ? 0 : 2
  }
  if (id === 'priceSpike') {
    next.preference = 'cost'
    next.tariff = {
      baseEURPerKWh: .26, baseSource: 'illustrative',
      bands: [
        { id: 'preset-peak', days: ALL_DAYS, start: '17:00', end: '21:00', rateEURPerKWh: .75 },
        { id: 'preset-midday', days: ALL_DAYS, start: '11:30', end: '14:30', rateEURPerKWh: .07 },
      ],
    }
  }
  if (id === 'lateRecovery') initial.tank = applyTankTemperatures(next, { upperC: 33, lowerC: 27 })
  return { config: next, state: initial, forecast: forecastForPreset(id, next, at) }
}

/** Surprise draws become known as the corresponding interval begins. */
export function presetDemandL(id: PresetId | null | undefined, config: Config, at: number): number {
  if (id !== 'demandSpike' && id !== 'backToBackDraws') return 0
  const minute = localMinute(at, config.location.timeZone)
  if (id === 'demandSpike') return minute === 18 * 60 ? 2 * mixedShowerL(config) : 0
  return minute === 17 * 60 || minute === 17 * 60 + 45 || minute === 18 * 60 + 15 ? mixedShowerL(config) : 0
}

/** A forecast revision is revealed when the simulation reaches its publication time. */
export function revisedPresetForecast(id: PresetId, forecast: WeatherForecast, at: number): WeatherForecast {
  if (id !== 'changingForecast' && id !== 'lateCloudBreak' || forecast.models.includes('revised')) return forecast
  const clearing = id === 'lateCloudBreak'
  if (localMinute(at, forecast.timeZone) < (clearing ? 13 * 60 : 12 * 60)) return forecast
  const updateDay = dayKey(at, forecast.timeZone)
  const revision = (hour: WeatherHour): WeatherHour => {
    if (hour.at < at || (clearing && dayKey(hour.at, forecast.timeZone) !== updateDay)) return hour
    return {
      ...hour, temperatureC: hour.temperatureC + (clearing ? 4 : -5),
      cloudCoverPct: clearing ? 22 : Math.max(87, hour.cloudCoverPct),
      directWm2: hour.directWm2 * (clearing ? 4.5 : .18), diffuseWm2: hour.diffuseWm2 * (clearing ? 1.4 : .55),
      shortwaveWm2: hour.shortwaveWm2 * (clearing ? 3.8 : .24), tiltedWm2: hour.tiltedWm2 * (clearing ? 4.1 : .26),
    }
  }
  return {
    ...forecast, hours: forecast.hours.map(revision), conservative: forecast.conservative.map(revision),
    optimistic: forecast.optimistic.map(revision), models: ['revised'],
  }
}

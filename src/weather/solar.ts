export const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const DEG_TO_RAD = Math.PI / 180
const dateFormats = new Map<string, Intl.DateTimeFormat>()

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function localDate(at: number, timeZone: string): string {
  let format = dateFormats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    })
    dateFormats.set(timeZone, format)
  }
  return format.format(at)
}

export function validTimeZone(timeZone: string): boolean {
  try {
    localDate(0, timeZone)
    return true
  } catch {
    return false
  }
}

export function nextDate(date: string, days = 1): string {
  return new Date(Date.parse(date) + DAY_MS * days).toISOString().slice(0, 10)
}

/** Earliest epoch instant on the requested local date, including local DST shifts. */
export function localMidnight(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(date)
  let lower = utcMidnight - DAY_MS
  let upper = utcMidnight + DAY_MS
  while (upper - lower > 1) {
    const midpoint = Math.floor((upper + lower) / 2)
    if (localDate(midpoint, timeZone) < date) lower = midpoint
    else upper = midpoint
  }
  return upper
}

interface Surface {
  latitude: number
  longitude: number
  tiltDeg: number
  azimuthDeg: number
}

interface SolarPosition {
  cosZenith: number
  cosIncidence: number
  extraterrestrialWm2: number
  solarHour: number
}

/** Approximate solar geometry with the NOAA fractional-year equation of time. */
export function solarPosition(at: number, surface: Surface): SolarPosition {
  const date = new Date(at)
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1)
  const yearEnd = Date.UTC(date.getUTCFullYear() + 1, 0, 1)
  const yearAngle = 2 * Math.PI * (at - yearStart - DAY_MS / 2) / (yearEnd - yearStart)
  const sinYear = Math.sin(yearAngle)
  const cosYear = Math.cos(yearAngle)
  const sinTwice = Math.sin(2 * yearAngle)
  const cosTwice = Math.cos(2 * yearAngle)
  const declination = 0.006918 - 0.399912 * cosYear + 0.070257 * sinYear
    - 0.006758 * cosTwice + 0.000907 * sinTwice
    - 0.002697 * Math.cos(3 * yearAngle) + 0.00148 * Math.sin(3 * yearAngle)
  const timeEquationMin = 229.18 * (0.000075 + 0.001868 * cosYear - 0.032077 * sinYear
    - 0.014615 * cosTwice - 0.040849 * sinTwice)
  const utcMinute = ((at % DAY_MS + DAY_MS) % DAY_MS) / 60000
  const solarMinute = ((utcMinute + timeEquationMin + surface.longitude * 4) % 1440 + 1440) % 1440
  const hourAngle = (solarMinute / 4 - 180) * DEG_TO_RAD
  const latitude = surface.latitude * DEG_TO_RAD
  const tilt = surface.tiltDeg * DEG_TO_RAD
  const azimuth = surface.azimuthDeg * DEG_TO_RAD
  const cosDeclination = Math.cos(declination)
  const vertical = Math.sin(latitude) * Math.sin(declination)
    + Math.cos(latitude) * cosDeclination * Math.cos(hourAngle)
  const east = -cosDeclination * Math.sin(hourAngle)
  const north = Math.cos(latitude) * Math.sin(declination)
    - Math.sin(latitude) * cosDeclination * Math.cos(hourAngle)
  return {
    cosZenith: vertical,
    cosIncidence: vertical * Math.cos(tilt) + Math.sin(tilt) * (east * Math.sin(azimuth) + north * Math.cos(azimuth)),
    extraterrestrialWm2: 1367 * (1.00011 + 0.034221 * cosYear + 0.00128 * sinYear
      + 0.000719 * cosTwice + 0.000077 * sinTwice),
    solarHour: solarMinute / 60,
  }
}

/** Isotropic sky and 20% reflective ground, consistent with the provider's GTI convention. */
export function diffuseAndGroundWm2(diffuse: number, horizontal: number, tiltDeg: number): number {
  const cosTilt = Math.cos(tiltDeg * DEG_TO_RAD)
  return diffuse * (1 + cosTilt) / 2 + 0.2 * horizontal * (1 - cosTilt) / 2
}

export function hourlyGeometry(at: number, surface: Surface) {
  let cosZenith = 0
  let cosIncidence = 0
  let extraterrestrial = 0
  let daylightHoursFraction = 0
  for (const fraction of [0.125, 0.375, 0.625, 0.875]) {
    const sun = solarPosition(at + HOUR_MS * fraction, surface)
    if (sun.cosZenith <= 0) continue
    cosZenith += sun.cosZenith / 4
    cosIncidence += Math.max(0, sun.cosIncidence) / 4
    extraterrestrial += sun.extraterrestrialWm2 * sun.cosZenith / 4
    daylightHoursFraction += 1 / 4
  }
  return { cosZenith, cosIncidence, extraterrestrial, daylightHoursFraction }
}

/** Search for apparent horizon crossings within a local calendar day. */
export function solarEvents(startAt: number, endAt: number, surface: Surface) {
  const threshold = Math.sin(-0.833 * DEG_TO_RAD)
  const aboveHorizon = (at: number) => solarPosition(at, surface).cosZenith > threshold
  let sunrise: number | null = null
  let sunset: number | null = null
  for (let at = startAt; at < endAt; at += HOUR_MS) {
    const end = Math.min(endAt, at + HOUR_MS)
    const sunWasUp = aboveHorizon(at)
    if (sunWasUp === aboveHorizon(end)) continue
    let lower = at
    let upper = end
    while (upper - lower > 1000) {
      const midpoint = Math.floor((lower + upper) / 2)
      if (aboveHorizon(midpoint) === sunWasUp) lower = midpoint
      else upper = midpoint
    }
    if (sunWasUp) sunset = upper
    else sunrise = upper
  }
  return { sunrise, sunset }
}

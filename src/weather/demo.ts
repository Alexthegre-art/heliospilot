import type { WeatherForecast, WeatherHour, WeatherRequest } from '../core/types'
import { clamp, diffuseAndGroundWm2, HOUR_MS, localDate, localMidnight, nextDate, solarEvents, solarPosition, validTimeZone } from './solar'

export function getDemoForecast(request: WeatherRequest, startMs = Date.now()): WeatherForecast {
  const timeZone = validTimeZone(request.timeZone) ? request.timeZone : 'UTC'
  const surface = {
    latitude: clamp(Number.isFinite(request.latitude) ? request.latitude : 37.9838, -90, 90),
    longitude: clamp(Number.isFinite(request.longitude) ? request.longitude : 23.7275, -180, 180),
    tiltDeg: clamp(Number.isFinite(request.tiltDeg) ? request.tiltDeg : 45, 0, 90),
    azimuthDeg: Number.isFinite(request.azimuthDeg) ? request.azimuthDeg : 180,
  }
  const firstDate = localDate(startMs, timeZone)
  const firstAt = localMidnight(firstDate, timeZone)
  const lastAt = localMidnight(nextDate(firstDate, 8), timeZone)
  const days = Array.from({ length: 8 }, (_, i) => {
    const date = nextDate(firstDate, i)
    const events = solarEvents(localMidnight(date, timeZone), localMidnight(nextDate(date), timeZone), surface)
    return { date, ...events }
  })
  const hours: WeatherHour[] = []
  for (let at = Math.floor(firstAt / HOUR_MS) * HOUR_MS; at <= lastAt; at += HOUR_MS) {
    const date = new Date(at)
    const dayOfYear = (at - Date.UTC(date.getUTCFullYear(), 0, 1)) / (HOUR_MS * 24)
    const season = Math.cos(2 * Math.PI * (dayOfYear - 200) / 365.25)
      * (surface.latitude < 0 ? -1 : 1)
    const latitude = Math.abs(surface.latitude)
    const solarHour = solarPosition(at, surface).solarHour
    const cloud = clamp(27 + 22 * Math.sin(dayOfYear * 1.27 + surface.longitude / 60)
      + 7 * Math.cos(solarHour / 4), 3, 80)
    const ambientC = 28 - 0.29 * latitude
      + (2 + 0.15 * latitude) * season
      + 4.5 * Math.cos((solarHour - 15) * Math.PI / 12)
    let directWm2 = 0
    let diffuseWm2 = 0
    let shortwaveWm2 = 0
    let tiltedWm2 = 0
    for (const fraction of [0.125, 0.375, 0.625, 0.875]) {
      const sun = solarPosition(at + HOUR_MS * fraction, surface)
      if (sun.cosZenith <= 0) continue
      const directNormal = 980 * Math.exp(-0.15 / Math.max(0.06, sun.cosZenith)) * (1 - 0.75 * cloud / 100)
      const direct = directNormal * sun.cosZenith
      const diffuse = (95 + cloud) * sun.cosZenith ** 0.55
      const horizontal = direct + diffuse
      directWm2 += direct / 4
      diffuseWm2 += diffuse / 4
      shortwaveWm2 += horizontal / 4
      tiltedWm2 += (directNormal * Math.max(sun.cosIncidence, 0)
        + diffuseAndGroundWm2(diffuse, horizontal, surface.tiltDeg)) / 4
    }
    hours.push({
      at, temperatureC: ambientC, cloudCoverPct: cloud, directWm2, diffuseWm2, shortwaveWm2, tiltedWm2,
      windKmh: 6 + 8 * Math.max(0, Math.sin(solarHour * Math.PI / 24)),
      humidityPct: clamp(72 - (ambientC - 15) * 1.3, 30, 94),
    })
  }
  const scenario = (solarFactor: number, degrees: number) => hours.map((hour) => ({
    ...hour, temperatureC: hour.temperatureC + degrees,
    directWm2: hour.directWm2 * solarFactor,
    diffuseWm2: hour.diffuseWm2 * solarFactor,
    shortwaveWm2: hour.shortwaveWm2 * solarFactor,
    tiltedWm2: hour.tiltedWm2 * solarFactor,
  }))
  return {
    hours, conservative: scenario(0.65, -2.5), optimistic: scenario(1.25, 2.5),
    timeZone, days, sunrise: days[0]?.sunrise ?? null, sunset: days[0]?.sunset ?? null,
    source: 'demo', updatedAt: null, confidence: 'low', models: [],
  }
}

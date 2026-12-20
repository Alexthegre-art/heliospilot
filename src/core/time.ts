import { STEP_MINUTES, STEP_MS } from './config'
import { newTemperatureTarget, overlapTargets, type TemperatureTarget } from './temperature'
import { rateOverrideAt, tariffAdjustments } from './cost'
import type { Config, DemandWindow, HouseholdConfig, TariffConfig, WeatherHour } from './types'

const DAY_MS = 86_400_000
const formatters = new Map<string, Intl.DateTimeFormat>()
const localCache = new Map<string, LocalTime>()
const daySlotsCache = new Map<string, number[]>()

interface LocalTime {
  date: string
  weekday: number
  minute: number
  year: number
  month: number
  day: number
}

function localTime(at: number, timeZone: string): LocalTime {
  const key = `${timeZone}:${at}`
  const cached = localCache.get(key)
  if (cached) return cached
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    } catch {
      formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    }
    formatters.set(timeZone, formatter)
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]))
  const year = Number(parts.year)
  const month = Number(parts.month)
  const day = Number(parts.day)
  const local = { year, month, day, date: `${parts.year}-${parts.month}-${parts.day}`, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), minute: Number(parts.hour) * 60 + Number(parts.minute) }
  if (localCache.size > 12_000) localCache.clear()
  localCache.set(key, local)
  return local
}

export function dayKey(at: number, timeZone: string): string {
  return localTime(at, timeZone).date
}

export function localMinute(at: number, timeZone: string): number {
  return localTime(at, timeZone).minute
}

export function localWeekday(at: number, timeZone: string): number {
  return localTime(at, timeZone).weekday
}

export function parseLocalMinute(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return NaN
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour < 24 && minute < 60 || hour === 24 && minute === 0 ? hour * 60 + minute : NaN
}

function utcDateKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

function daySlots(date: string, timeZone: string): number[] {
  const key = `${timeZone}:${date}`
  const cached = daySlotsCache.get(key)
  if (cached) return cached
  const utcMidnight = Date.parse(`${date}T00:00:00Z`)
  const slots: number[] = []
  for (let t = utcMidnight - 14 * 3_600_000; t < utcMidnight + DAY_MS + 14 * 3_600_000; t += STEP_MS) {
    if (dayKey(t, timeZone) === date) slots.push(t)
  }
  if (daySlotsCache.size > 100) daySlotsCache.clear()
  daySlotsCache.set(key, slots)
  return slots
}

export function startOfDay(at: number, timeZone: string): number {
  return daySlots(dayKey(at, timeZone), timeZone)[0] ?? Math.floor(at / DAY_MS) * DAY_MS
}

export function endOfDay(at: number, timeZone: string): number {
  const slots = daySlots(dayKey(at, timeZone), timeZone)
  return slots.length ? slots[slots.length - 1] + STEP_MS : startOfDay(at, timeZone) + DAY_MS
}

/** First actual slot at or after local time. Repeated times choose the earlier occurrence. */
export function localTimeOnDay(at: number, timeZone: string, time: string): number {
  const minute = parseLocalMinute(time)
  const slots = daySlots(dayKey(at, timeZone), timeZone)
  return slots.find((slot) => localMinute(slot, timeZone) >= minute) ?? slots[slots.length - 1] ?? at
}

export function mixedShowerL(config: Config): number {
  return config.household.showerMinutes * config.household.flowLPerMinute
}

export function householdIsAway(household: HouseholdConfig, at: number): boolean {
  return household.mode !== 'home' && (household.awayUntil === null || at < household.awayUntil)
}

interface WindowSlot {
  at: number
  from: number
  minutes: number
}

function slotsForWindow(window: DemandWindow, date: string, nextDate: string, timeZone: string): WindowSlot[] {
  const start = parseLocalMinute(window.start)
  const end = parseLocalMinute(window.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= 1440 || start === end) return []
  const today = daySlots(date, timeZone)
  const tomorrow = daySlots(nextDate, timeZone)
  const endsNextDay = end < start
  const overlap = (slots: number[], from: number, to: number) => slots.flatMap((slot) => {
    const minute = localMinute(slot, timeZone)
    const first = Math.max(minute, from)
    const minutes = Math.min(minute + STEP_MINUTES, to) - first
    return minutes > 0 ? [{ at: slot, from: first - minute, minutes }] : []
  })
  const matches = overlap(today, start, endsNextDay ? 1440 : end)
  if (endsNextDay) matches.push(...overlap(tomorrow, 0, end))
  if (matches.length) return matches
  const shifted = (endsNextDay ? tomorrow : today).find((slot) => localMinute(slot, timeZone) >= end) ?? tomorrow[0]
  return shifted === undefined ? [] : [{ at: shifted, from: 0, minutes: STEP_MINUTES }]
}

function* dailyWindows(config: Config, at: number, steps: number) {
  if (!steps || !config.household.windows.length) return
  const { household, location: { timeZone } } = config
  const firstDay = Date.parse(`${dayKey(at, timeZone)}T00:00:00Z`) - DAY_MS
  const lastDay = Date.parse(`${dayKey(at + (steps - 1) * STEP_MS, timeZone)}T00:00:00Z`)
  for (let utcDay = firstDay; utcDay <= lastDay; utcDay += DAY_MS) {
    const date = utcDateKey(utcDay)
    const nextDate = utcDateKey(utcDay + DAY_MS)
    const weekday = new Date(utcDay).getUTCDay()
    yield household.windows.filter((window) => window.days.includes(weekday))
      .map((window) => ({ window, slots: slotsForWindow(window, date, nextDate, timeZone) })).filter(({ slots }) => slots.length)
  }
}

/** Requested mixed water for consecutive real-time slots. Total window volume is DST invariant. */
export function demandSchedule(config: Config, at: number, steps: number): number[] {
  const schedule = Array<number>(steps).fill(0)
  const { household } = config
  for (const activeWindows of dailyWindows(config, at, steps)) {
    for (const { slots } of activeWindows) {
      const start = slots[0].at
      const guests = household.guestsUntil === null || start < household.guestsUntil ? household.guests : 0
      const minutes = slots.reduce((total, slot) => total + slot.minutes, 0)
      const litersPerMinute = (household.people + guests) * household.showersPerPerson * mixedShowerL(config) / activeWindows.length / minutes
      for (const slot of slots) {
        const index = (slot.at - at) / STEP_MS
        if (Number.isInteger(index) && index >= 0 && index < steps && !householdIsAway(household, slot.at)) schedule[index] += litersPerMinute * slot.minutes
      }
    }
  }
  return schedule
}

export function demandAt(config: Config, at: number): number {
  return demandSchedule(config, at, 1)[0]
}

/** Temperature targets share elapsed real-time slots with the legacy volume schedule. */
export function temperatureSchedule(config: Config, at: number, steps: number): (TemperatureTarget | undefined)[] {
  const targets: (TemperatureTarget | undefined)[] = Array(steps).fill(undefined)
  if (!config.household.windows.some(({ targetC }) => Number.isFinite(targetC))) return targets
  for (const daily of dailyWindows(config, at, steps)) {
    for (const { window, slots } of daily) {
      if (window.targetC === undefined || !Number.isFinite(window.targetC)) continue
      const first = slots[0]
      const last = slots[slots.length - 1]
      const startAt = first.at + first.from * 60_000
      const endAt = last.at + (last.from + last.minutes) * 60_000
      for (const slot of slots) {
        const index = (slot.at - at) / STEP_MS
        if (!Number.isInteger(index) || index < 0 || index >= steps || householdIsAway(config.household, slot.at)) continue
        const target = newTemperatureTarget(window.targetC, startAt, endAt, slot.minutes, slot.at === first.at)
        const prior = targets[index]
        targets[index] = prior ? overlapTargets(prior, target) : target
      }
    }
  }
  return targets
}

export function tariffAt(tariff: TariffConfig, at: number, timeZone: string): number {
  const fee = tariffAdjustments(tariff)
  const override = rateOverrideAt(tariff, at)
  if (override !== undefined) return override + fee
  const { minute, weekday } = localTime(at, timeZone)
  for (const band of tariff.bands) {
    const start = parseLocalMinute(band.start)
    const end = parseLocalMinute(band.end)
    if (start <= end && band.days.includes(weekday) && minute >= start && minute < end) return band.rateEURPerKWh + fee
    if (end < start && (minute >= start && band.days.includes(weekday) || minute < end && band.days.includes((weekday + 6) % 7))) return band.rateEURPerKWh + fee
  }
  return tariff.baseEURPerKWh + fee
}

/** Metered energy is uniform within each modeled slot, including tariff boundary intervals. */
export function intervalTariffAt(tariff: TariffConfig, at: number, timeZone: string): number {
  const initialRate = tariffAt(tariff, at, timeZone)
  if (!tariff.intervals?.length && tariff.bands.every((band) => parseLocalMinute(band.start) % STEP_MINUTES === 0 && parseLocalMinute(band.end) % STEP_MINUTES === 0)) return initialRate
  let total = initialRate
  for (let minute = 1; minute < STEP_MINUTES; minute += 1) total += tariffAt(tariff, at + minute * 60_000, timeZone)
  return total / STEP_MINUTES
}

export function weatherAt(hours: WeatherHour[], at: number): WeatherHour {
  let left = 0
  let right = hours.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (hours[mid].at <= at) left = mid + 1
    else right = mid
  }
  const prior = hours[left - 1]
  const next = hours[left]
  const recent = prior && at - prior.at < 3_600_000
  const baseline = prior ?? next
  if (!baseline) return { at, temperatureC: 15, cloudCoverPct: 100, directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: 0, windKmh: 0, humidityPct: 60 }
  const fraction = prior && next && recent ? (at - prior.at) / (next.at - prior.at) : 0
  return {
    at,
    temperatureC: baseline.temperatureC + fraction * ((next?.temperatureC ?? baseline.temperatureC) - baseline.temperatureC),
    cloudCoverPct: baseline.cloudCoverPct + fraction * ((next?.cloudCoverPct ?? baseline.cloudCoverPct) - baseline.cloudCoverPct),
    directWm2: recent ? baseline.directWm2 : 0,
    diffuseWm2: recent ? baseline.diffuseWm2 : 0,
    shortwaveWm2: recent ? baseline.shortwaveWm2 : 0,
    tiltedWm2: recent ? baseline.tiltedWm2 : 0,
    windKmh: baseline.windKmh + fraction * ((next?.windKmh ?? baseline.windKmh) - baseline.windKmh),
    humidityPct: baseline.humidityPct + fraction * ((next?.humidityPct ?? baseline.humidityPct) - baseline.humidityPct),
  }
}

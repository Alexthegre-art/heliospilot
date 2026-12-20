import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInitialState, STEP_MS } from '../src/core/config'
import { runComparison } from '../src/core/comparison'
import { endOfDay, startOfDay } from '../src/core/time'
import type { Config, PlanOptions, TemperatureService, WeatherForecast } from '../src/core/types'
import type { BoxEnergyStats } from '../src/hardware/boxEnergyStats'
import { planBoxHeating } from './box-heat-plan'

type LoggedReading = { at: number; heatPump?: { tankC?: number; dhwEnabled?: boolean }; relay?: { enabled?: boolean } }

export async function estimateBoxDay(directory: string, config: Config, forecast: WeatherForecast, now: number,
  options: Pick<PlanOptions, 'effectivePumpOutputFactor' | 'heatPumpAllowedAt' | 'liveHeatSetpointC' | 'maintenanceBandC'>): Promise<BoxEnergyStats | undefined> {
  const zone = config.location.timeZone
  const dayAt = startOfDay(now, zone)
  const end = endOfDay(now, zone)
  if (forecast.hours[0]?.at > dayAt || (forecast.hours.at(-1)?.at ?? 0) < end - 3_600_000) return
  const rows: LoggedReading[] = []
  for (const date of new Set([dayAt, now].map(at => new Date(at).toISOString().slice(0, 10)))) {
    try {
      const log = await readFile(join(directory, 'telemetry', date + '.jsonl'), 'utf8')
      for (const line of log.split('\n')) {
        try {
          const row = JSON.parse(line) as LoggedReading
          if (row.at >= dayAt && row.at <= now) rows.push(row)
        } catch { /* Incomplete log line. */ }
      }
    } catch { /* The comparison needs an observed starting temperature. */ }
  }
  const reading = rows.find(row => row.at < dayAt + STEP_MS && Number.isFinite(row.heatPump?.tankC))
  const initialTankC = reading?.heatPump?.tankC
  if (!reading || initialTankC === undefined) return
  const initial = { ...createInitialState(config, dayAt), tank: { upperC: initialTankC, lowerC: initialTankC } }
  let relayMinutes: number | null = null, dhwMinutes: number | null = null
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1], current = rows[i]
    const minutes = (current.at - previous.at) / 60_000
    if (minutes <= 0 || minutes > 3) continue
    const onMinutes = (before: boolean, after: boolean) => (Number(before) + Number(after)) * minutes / 2
    if (typeof previous.relay?.enabled === 'boolean' && typeof current.relay?.enabled === 'boolean') {
      relayMinutes = (relayMinutes ?? 0) + onMinutes(previous.relay.enabled, current.relay.enabled)
    }
    if (typeof previous.heatPump?.dhwEnabled === 'boolean' && typeof current.heatPump?.dhwEnabled === 'boolean') {
      dhwMinutes = (dhwMinutes ?? 0) + onMinutes(previous.heatPump.dhwEnabled, current.heatPump.dhwEnabled)
    }
  }
  const { plan } = planBoxHeating(config, initial, forecast, {
    ...options, alternatives: false, compareWarmWindows: true, horizonHours: (end - dayAt) / 3_600_000,
  })
  const [baseline] = runComparison(config, initial, forecast, { ...options, strategyIds: ['solarReactive'] })
  const summary = (kWh: number, service?: TemperatureService) => ({
    kWh, covered: service?.compliantCheckpoints ?? 0, checkpoints: service?.checkpoints ?? 0,
  })
  const withHelioPilot = summary(plan.electricityKWh, plan.projections.find(scenario => scenario.scenario === 'expected')?.temperatureService)
  const withoutHelioPilot = summary(baseline.electricityKWh, baseline.temperatureService)
  const equalService = withHelioPilot.checkpoints === withoutHelioPilot.checkpoints &&
    withHelioPilot.covered === withHelioPilot.checkpoints && withoutHelioPilot.covered === withoutHelioPilot.checkpoints &&
    Math.max(plan.shortfallL, baseline.unmetL) <= .01
  return { dayAt, initialTankC, initialReadingAt: reading.at, withHelioPilot, withoutHelioPilot,
    savingKWh: equalService ? withoutHelioPilot.kWh - withHelioPilot.kWh : null, baseline: config.conventional?.mode ?? 'timer',
    recorded: { at: rows.at(-1)?.at ?? reading.at,
      relayKWh: relayMinutes === null ? null : relayMinutes / 60 * config.resistance.powerKW, dhwMinutes } }
}

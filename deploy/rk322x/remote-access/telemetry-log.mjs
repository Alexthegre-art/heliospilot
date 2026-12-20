import { appendFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const intervalMs = 60_000
const daysToKeep = 30

export function createTelemetryLog(stateDirectory, statusUrl = 'http://127.0.0.1:4173/api/controller/status') {
  const setup = join(stateDirectory, 'admin-setup.json')
  const logs = join(stateDirectory, 'telemetry')
  let recording = false
  let lastRecordedAt = 0
  let lastDay

  return async function record() {
    const at = Date.now()
    if (recording || at - lastRecordedAt < intervalMs - 1000 || !existsSync(setup)) return
    recording = true
    try {
      let reading
      try {
        const reply = await fetch(statusUrl, { signal: AbortSignal.timeout(6000), cache: 'no-store' })
        if (reply.ok) reading = await reply.json()
      } catch { /* Log the gap without inventing readings. */ }

      const day = new Date(at).toISOString().slice(0, 10)
      mkdirSync(logs, { recursive: true, mode: 0o700 })
      if (day !== lastDay) {
        const cutoff = new Date(at - (daysToKeep - 1) * 86_400_000).toISOString().slice(0, 10)
        for (const name of readdirSync(logs)) {
          if (/^\d{4}-\d{2}-\d{2}(\.(commands|decisions))?\.jsonl$/.test(name) && name.slice(0, 10) < cutoff) unlinkSync(join(logs, name))
        }
        lastDay = day
      }

      const relay = reading?.status === 'live' && typeof reading.enabled === 'boolean'
        ? { enabled: reading.enabled, at: Number.isFinite(reading.lastReadAt) ? reading.lastReadAt : null } : null
      const heatPump = reading?.heatPump?.status === 'live' ? {
        tankC: Number.isFinite(reading.heatPump.tankC) ? reading.heatPump.tankC : null,
        targetC: Number.isFinite(reading.heatPump.targetC) ? reading.heatPump.targetC : null,
        dhwEnabled: typeof reading.heatPump.dhwEnabled === 'boolean' ? reading.heatPump.dhwEnabled : null,
      } : null
      appendFileSync(join(logs, `${day}.jsonl`), `${JSON.stringify({ at, boxReachable: Boolean(reading), relay, heatPump })}\n`, {
        mode: 0o600, flush: true,
      })
      lastRecordedAt = at
    } finally {
      recording = false
    }
  }
}

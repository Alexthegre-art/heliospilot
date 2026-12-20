import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { BoxDecision } from '../src/hardware/boxDecision'

export function createBoxDecisionLog(directory: string) {
  const telemetry = join(directory, 'telemetry')
  let latest: { key: string; at: number } | undefined
  return async (decision: BoxDecision) => {
    const key = JSON.stringify([decision.state, decision.plan])
    if (latest?.key === key && decision.at - latest.at < 3_600_000) return latest.at
    const day = new Date(decision.at).toISOString().slice(0, 10)
    try {
      await mkdir(telemetry, { recursive: true, mode: 0o700 })
      await appendFile(join(telemetry, `${day}.decisions.jsonl`), JSON.stringify(decision) + '\n',
        { mode: 0o600, flush: true })
      latest = { key, at: decision.at }
      return decision.at
    } catch { return undefined }
  }
}

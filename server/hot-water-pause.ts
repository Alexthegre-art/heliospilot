import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HotWaterPause } from '../src/hardware/hotWaterPause.ts'

export function createHotWaterPause(directory: string | undefined) {
  const file = directory && join(directory, 'hot-water-pause.json')
  let state: HotWaterPause | null = null
  const loaded = file ? readFile(file, 'utf8').then(json => {
    const saved = JSON.parse(json) as HotWaterPause
    if (!Number.isSafeInteger(saved.until) || typeof saved.pumpStopped !== 'boolean' || typeof saved.relayStopped !== 'boolean') {
      throw new Error('Invalid hot water pause state')
    }
    state = saved
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  }) : Promise.resolve()
  // Keep the original load failure available to callers without an unhandled rejection at startup.
  void loaded.catch(() => {})
  let pending = Promise.resolve()

  function current() {
    return state && state.until > Date.now() ? state : null
  }

  function update(transform: (existing: HotWaterPause | null) => HotWaterPause | null) {
    const operation = pending.then(async () => {
      await loaded
      if (!file) throw new Error('Missing controller state directory')
      const next = transform(current())
      if (next && next !== state) {
        await writeFile(file + '.new', JSON.stringify(next), { mode: 0o600, flush: true })
        await rename(file + '.new', file)
        state = next
      }
      return next
    })
    pending = operation.then(() => {}, () => {})
    return operation
  }

  return {
    async read() { await loaded; await pending; return current() },
    activate(until: number) {
      return update(existing => existing ?? { until, pumpStopped: false, relayStopped: false })
    },
    acknowledge(until: number, pumpStopped: boolean, relayStopped: boolean) {
      return update(existing => existing?.until === until ? {
        ...existing, pumpStopped: existing.pumpStopped || pumpStopped, relayStopped: existing.relayStopped || relayStopped,
      } : existing)
    },
  }
}

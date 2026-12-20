import { open, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type ChangeDhw = (enabled: boolean, targetC: number, prepare: () => Promise<void>) =>
  Promise<'busy' | 'manual' | 'unchanged' | 'at-target' | 'changed'>
type Lease = { targetC: number; until: number }

export function createDhwLease(directory: string | undefined, change: ChangeDhw) {
  const file = directory ? join(directory, 'dhw-lease.json') : undefined
  let busy = false

  async function read(): Promise<Lease | undefined> {
    if (!file) return
    try { return JSON.parse(await readFile(file, 'utf8')) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  async function run(targetC?: number, until?: number) {
    if (!file || busy) return 'rejected'
    busy = true
    try {
      const current = await read()
      const now = Date.now()
      if (current && current.until <= now) {
        const stopped = await change(false, current.targetC, async () => {})
        if (stopped !== 'busy') await unlink(file)
        return 'rejected'
      }
      if (targetC === undefined || until === undefined || until <= now || until - now > 15 * 60_000) return 'rejected'
      async function persist() {
        const temporary = `${file}.new`
        await writeFile(temporary, JSON.stringify({ targetC, until }), { mode: 0o600, flush: true })
        await rename(temporary, file!)
        if (directory && process.platform === 'linux') {
          const handle = await open(directory, 'r')
          try { await handle.sync() } finally { await handle.close() }
        }
      }
      if (current) {
        if (current.targetC !== targetC) return 'rejected'
        if (current.until < until) await persist()
        return 'renewed'
      }
      const started = await change(true, targetC, async () => {
        await persist()
      })
      return started === 'changed' ? 'started' : 'rejected'
    } finally { busy = false }
  }

  function recover() {
    void run().catch(error => console.warn('[HelioPilot] DHW stop pending:', error instanceof Error ? error.message : 'unavailable'))
  }
  const timer = file ? setInterval(recover, 15_000) : undefined
  timer?.unref()
  if (file) recover()
  async function cancel(targetC: number) {
    if (busy) return false
    busy = true
    try {
      const result = await change(false, targetC, async () => {})
      const stopped = result === 'changed' || result === 'unchanged'
      if (file && stopped) await unlink(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
      return stopped
    } finally { busy = false }
  }
  return { run, cancel, stop: () => clearInterval(timer) }
}

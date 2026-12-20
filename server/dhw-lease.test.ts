import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createDhwLease } from './dhw-lease'

it('distinguishes a confirmed start from an extension of existing control', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'heliopilot-lease-'))
  const change = vi.fn(async (_enabled: boolean, _targetC: number, prepare: () => Promise<void>) => {
    await prepare()
    return 'changed' as const
  })
  const lease = createDhwLease(directory, change)
  try {
    // Let startup recovery finish reading the current lease before sending a request.
    await vi.waitFor(async () => {
      expect(await lease.run(55, Date.now() + 60_000)).toBe('started')
    })
    expect(await lease.run(55, Date.now() + 120_000)).toBe('renewed')
    expect(change).toHaveBeenCalledTimes(1)
  } finally {
    lease.stop()
    await rm(directory, { recursive: true, force: true })
  }
})

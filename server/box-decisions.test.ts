import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createBoxDecisionLog } from './box-decisions'

it('retains the original decision ID until the situation changes or an hour elapses', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'heliopilot-decisions-'))
  const at = Date.UTC(2026, 11, 8, 12)
  const record = createBoxDecisionLog(directory)
  try {
    expect(await record({ state: 'forecast', at })).toBe(at)
    expect(await record({ state: 'forecast', at: at + 60_000 })).toBe(at)
    expect(await record({ state: 'forecast', at: at + 3_600_000 })).toBe(at + 3_600_000)
    expect(await record({ state: 'temperature', at: at + 3_660_000 })).toBe(at + 3_660_000)
    const stored = await readFile(join(directory, 'telemetry', '2026-12-08.decisions.jsonl'), 'utf8')
    expect(stored.trim().split('\n').map(line => JSON.parse(line).state)).toEqual(['forecast', 'forecast', 'temperature'])
  } finally { await rm(directory, { recursive: true, force: true }) }
})

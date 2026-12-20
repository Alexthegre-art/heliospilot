import type { Config } from '../core/types'

export interface SharedSetup {
  config: Config | null
  revision: string
}

export async function readSharedSetup(): Promise<SharedSetup> {
  const response = await fetch('/api/admin/setup', { cache: 'no-store', signal: AbortSignal.timeout(3500) })
  if (!response.ok) throw new Error('Unable to load admin setup')
  const setup = await response.json()
  if (typeof setup?.revision !== 'string' || !('config' in setup)) throw new Error('Invalid shared setup')
  return setup
}

export async function writeSharedSetup(config: Config, revision: string): Promise<SharedSetup> {
  const response = await fetch('/api/admin/setup', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` },
    body: JSON.stringify(config),
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 412) throw new Error('conflict')
  if (!response.ok) throw new Error('Unable to save admin setup')
  return response.json()
}

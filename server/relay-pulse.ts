export interface TimedRelay {
  read(): Promise<{ enabled: unknown; seconds: unknown }>
  write(enabled: boolean, seconds: number): Promise<unknown>
}

export const RELAY_PULSE_SECONDS = 180

export async function startTimedRelay(relay: TimedRelay) {
  const before = await relay.read()
  if (before.enabled !== false || before.seconds !== 0) return false

  try {
    await relay.write(true, RELAY_PULSE_SECONDS)
    const after = await relay.read()
    if (after.enabled !== true || typeof after.seconds !== 'number' || after.seconds <= 0 || after.seconds > RELAY_PULSE_SECONDS) {
      throw new Error('Resistance countdown was not verified')
    }
    return true
  } catch (error) {
    try { await relay.write(false, 0) } catch { console.warn('[HelioPilot] Could not confirm resistance shutdown after a failed command') }
    throw error
  }
}

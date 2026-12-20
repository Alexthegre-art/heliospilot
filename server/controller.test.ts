import { createServer } from 'node:http'
import { access, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createLocalController, isPrivateIPv4 } from './controller'
import { buildDhwCommand, buildEcoCommand, createHeatPumpMonitor, decodeHeatPumpStatus } from './iletcomfort'
import { RELAY_PULSE_SECONDS, startTimedRelay } from './relay-pulse'

const device = vi.hoisted(() => ({
  connect: vi.fn(async () => true), get: vi.fn<() => Promise<unknown>>(async () => false),
  set: vi.fn(async (_options: unknown) => true), on: vi.fn(), disconnect: vi.fn(),
}))
const { discoverRelay, createDevice } = vi.hoisted(() => ({ discoverRelay: vi.fn(), createDevice: vi.fn() }))
vi.mock('./relay-discovery.ts', () => ({ discoverRelay }))
vi.mock('tuyapi', () => ({ default: class { constructor(options: unknown) { createDevice(options); return device } } }))

const config = {
  HELIOPILOT_RELAY_IP: '192.168.10.23', HELIOPILOT_RELAY_ID: 'test-device', HELIOPILOT_RELAY_KEY: '1234567890123456',
}

describe('local relay status', () => {
  it('only starts an idle relay and confirms its native timer', async () => {
    const relay = {
      read: vi.fn().mockResolvedValueOnce({ enabled: false, seconds: 0 }).mockResolvedValueOnce({ enabled: true, seconds: RELAY_PULSE_SECONDS }),
      write: vi.fn(),
    }
    expect(await startTimedRelay(relay)).toBe(true)
    expect(relay.write.mock.calls).toEqual([[true, RELAY_PULSE_SECONDS]])
    relay.read.mockResolvedValueOnce({ enabled: true, seconds: 0 })
    expect(await startTimedRelay(relay)).toBe(false)
    expect(relay.write).toHaveBeenCalledTimes(1)
  })

  it('turns the relay off if the native timer is missing after the write', async () => {
    const relay = {
      read: vi.fn().mockResolvedValueOnce({ enabled: false, seconds: 0 }).mockResolvedValueOnce({ enabled: true, seconds: 0 }),
      write: vi.fn(),
    }
    await expect(startTimedRelay(relay)).rejects.toThrow('countdown')
    expect(relay.write.mock.calls).toEqual([[true, RELAY_PULSE_SECONDS], [false, 0]])
  })

  it('serves the configured measurement log without requiring a relay', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'heliopilot-observations-'))
    const file = join(directory, 'observations.json')
    const controller = createLocalController({ HELIOPILOT_OBSERVATIONS_FILE: file })
    const server = createServer((request, response) => { controller.serve(request, response) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const url = `http://127.0.0.1:${port}/api/controller/observations`
      expect((await fetch(url)).status).toBe(503)
      const log = JSON.stringify([{ endAt: 123, upperEndC: 37 }])
      await writeFile(file, log)
      const result = await fetch(url)
      expect(result.headers.get('Cache-Control')).toBe('no-store')
      expect(await result.text()).toBe(log)
      expect((await fetch(url, { method: 'POST' })).status).toBe(405)
    } finally {
      controller.stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await unlink(file).catch(() => undefined)
      await rmdir(directory)
    }
  })

  it('accepts a LAN address and excludes public hosts', () => {
    expect(isPrivateIPv4('172.16.0.5')).toBe(true)
    expect(isPrivateIPv4('172.32.0.5')).toBe(false)
    expect(isPrivateIPv4('8.8.8.8')).toBe(false)
  })

  it.each([[false, 'live', false], [0, 'unavailable', null]] as const)('reports telemetry value %s as %s', async (value, status, enabled) => {
    device.get.mockResolvedValueOnce(value)
    const controller = createLocalController(config)
    const server = createServer((request, response) => { controller.serve(request, response) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const url = `http://127.0.0.1:${port}/api/controller/status`
      expect(await (await fetch(url)).json()).toMatchObject({ status, enabled })
      expect((await fetch(url, { method: 'POST' })).status).toBe(405)
    } finally {
      controller.stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('uses the discovered relay address after its DHCP address changes', async () => {
    device.connect.mockRejectedValueOnce(new Error('Old address is unavailable'))
    discoverRelay.mockResolvedValueOnce('192.168.10.24')
    const controller = createLocalController(config)
    const server = createServer((request, response) => { controller.serve(request, response) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      expect(discoverRelay).toHaveBeenLastCalledWith('test-device', '3.3', isPrivateIPv4)
      expect(createDevice).toHaveBeenLastCalledWith(expect.objectContaining({ ip: '192.168.10.24', id: 'test-device' }))
      const { port } = server.address() as { port: number }
      const result = await fetch(`http://127.0.0.1:${port}/api/controller/status`)
      expect(await result.json()).toMatchObject({ status: 'live', enabled: false })
    } finally {
      controller.stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('KJRH-120F hot water telemetry', () => {
  function statusFrame(flags: number, tank: number) {
    const body = Buffer.from('010d076803031e28323a37191905412319053c223c142e0080', 'hex')
    body[1] = flags
    body[22] = tank
    const frame = Buffer.concat([Buffer.from([0xaa, body.length + 10, 0xc3, 0, 0, 0, 0, 0, 0, 3]), body])
    const checksum = -frame.subarray(1).reduce((sum, byte) => sum + byte, 0) & 0xff
    return Buffer.concat([frame, Buffer.from([checksum])]).toString('hex')
  }

  it('pauses both heaters, confirms they are off, and blocks automatic restarts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'heliopilot-pause-'))
    const serial = '0000C3ABC171H120F0001'
    const nativeFetch = globalThis.fetch
    const key = 'a'.repeat(64)
    let pumpOn = true
    let relayOn = true
    device.get.mockImplementation(async () => relayOn)
    device.set.mockImplementation(async () => { relayOn = false; return true })
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (!input.startsWith('https://eu.dollin.net/')) return nativeFetch(input, init)
      if (input.endsWith('/login')) return Response.json({ code: 0, data: { accessToken: 'test-token' } })
      if (input.endsWith('/list')) return Response.json({ code: 0, data: [{ sn: serial, applianceCode: 'test' }] })
      const { command } = JSON.parse(String(init?.body))
      const frame = Buffer.from(command, 'hex')
      if (frame[9] === 2) pumpOn = Boolean(frame[11] & 4)
      return Response.json({ code: 0, data: statusFrame(pumpOn ? 0x0d : 0x09, 30) })
    }))
    const controller = createLocalController({ ...config, STATE_DIRECTORY: directory, HELIOPILOT_HEATING_KEY: key,
      HELIOPILOT_APPROVED_SETUP_REVISION: 'test', HELIOPILOT_DHW_ENABLED: '1', HELIOPILOT_DHW_QUIET_START: '00:00',
      HELIOPILOT_DHW_QUIET_END: '00:00', HELIOPILOT_RELAY_COUNTDOWN_DP: '9', ...testClient, HELIOPILOT_ILET_ACCOUNT: 'test',
      HELIOPILOT_ILET_PASSWORD: 'test', HELIOPILOT_ILET_DEVICE: serial })
    const server = createServer((request, response) => { controller.serve(request, response) })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
      const status = () => fetch(base + '/api/controller/status').then(reply => reply.json())
      await vi.waitFor(async () => expect(await status()).toMatchObject({ enabled: true, heatPump: { dhwEnabled: true } }))
      const until = Date.now() + 180_000
      const headers = { Authorization: 'Bearer ' + key, 'X-Heliopilot-Until': String(until), 'X-Heliopilot-Target': '50' }
      expect((await fetch(base + '/api/internal/hot-water-pause', { method: 'POST', headers })).status).toBe(202)
      await vi.waitFor(async () => expect(await status()).toMatchObject({
        enabled: false, heatPump: { dhwEnabled: false }, hotWaterPause: { until, pumpStopped: true, relayStopped: true },
      }))
      expect((await fetch(base + '/api/internal/dhw', { method: 'POST', headers })).status).toBe(409)
      expect((await fetch(base + '/api/internal/resistance-pulse', { method: 'POST', headers })).status).toBe(409)
    } finally {
      controller.stop()
      await new Promise<void>(resolve => server.close(() => resolve()))
      vi.unstubAllGlobals()
      device.get.mockImplementation(async () => false)
      device.set.mockImplementation(async () => true)
      await unlink(join(directory, 'hot-water-pause.json')).catch(() => undefined)
      await rmdir(directory)
    }
  })

  it('distinguishes the measured tank temperature from the DHW target and setting', () => {
    expect(decodeHeatPumpStatus(statusFrame(0x0d, 46))).toEqual({ tankC: 46, targetC: 50, dhwEnabled: true })
    expect(decodeHeatPumpStatus(statusFrame(0x09, 0xff))).toEqual({ tankC: null, targetC: 50, dhwEnabled: false })
  })

  it('rejects a damaged response instead of reporting live telemetry', () => {
    expect(() => decodeHeatPumpStatus(statusFrame(0x0d, 46).slice(0, -2))).toThrow()
  })

  it('builds a DHW-only write while retaining climate and temperature fields', () => {
    const on = Buffer.from(buildDhwCommand(statusFrame(0x09, 30), true), 'hex')
    const off = Buffer.from(buildDhwCommand(statusFrame(0x0d, 30), false), 'hex')
    expect(on[11]).toBe(5)
    expect(off[11]).toBe(1)
    expect([...on.subarray(12, 18)]).toEqual([3, 30, 40, 50, 58, 1])
    expect(on.subarray(12, 18)).toEqual(off.subarray(12, 18))
    expect(on.subarray(1).reduce((sum, byte) => sum + byte, 0) % 256).toBe(0)
    expect(() => buildDhwCommand(statusFrame(0x49, 30), true)).toThrow('unavailable')
  })

  function ecoFrame(flags: number) {
    const frame = Buffer.from([0xaa, 16, 0xc3, 0, 0, 0, 0, 0, 0, 3, 7, flags, 8, 0, 19, 0, 0])
    frame[16] = -frame.subarray(1, -1).reduce((sum, byte) => sum + byte, 0) & 255
    return frame.toString('hex')
  }

  it('changes only the ECO switch bit while preserving its timer and schedule', () => {
    const disabled = Buffer.from(buildEcoCommand(ecoFrame(3), false), 'hex')
    expect([...disabled.subarray(10, -1)]).toEqual([7, 2, 8, 0, 19, 0, 0])
    expect(disabled.subarray(1).reduce((sum, byte) => sum + byte, 0) % 256).toBe(0)
    expect(() => buildEcoCommand(statusFrame(0x0d, 30), false)).toThrow('schedule')
  })

  it('confirms ECO off before starting DHW and restores it after DHW stops', async () => {
    const serial = '0000C3ABC171H120F0001'
    const directory = await mkdtemp(join(tmpdir(), 'heliopilot-eco-'))
    const pending = join(directory, 'dhw-eco-pending')
    const writes: string[] = []
    let enabled = false
    let eco = 3
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/login')) return Response.json({ code: 0, data: { accessToken: 'test-token' } })
      if (url.endsWith('/list')) return Response.json({ code: 0, data: [{ sn: serial, applianceCode: 'test' }] })
      const { command } = JSON.parse(String(init.body))
      const frame = Buffer.from(command, 'hex')
      if (frame[10] === 7) {
        if (frame[9] === 2) {
          await access(pending)
          eco = frame[11] & 1 ? frame[11] : 0
          writes.push(eco & 1 ? 'eco-on' : 'eco-off')
        }
        return Response.json({ code: 0, data: ecoFrame(eco) })
      }
      if (frame[9] === 2) {
        enabled = Boolean(frame[11] & 4)
        writes.push(enabled ? 'dhw-on' : 'dhw-off')
      }
      return Response.json({ code: 0, data: statusFrame(enabled ? 0x0d : 0x09, 30) })
    }))
    const pump = createHeatPumpMonitor({ ...testClient, HELIOPILOT_ILET_ACCOUNT: 'test', HELIOPILOT_ILET_PASSWORD: 'test',
      HELIOPILOT_ILET_DEVICE: serial, HELIOPILOT_ECO_WITH_DHW: '1', STATE_DIRECTORY: directory })
    try {
      await vi.waitFor(() => expect(pump.status().ecoEnabled).toBe(true))
      expect(await pump.changeDhw(true, 50, async () => {})).toBe('changed')
      expect(pump.status()).toMatchObject({ dhwEnabled: true, ecoEnabled: false })
      expect(await pump.changeDhw(false, 50, async () => {})).toBe('changed')
      expect(pump.status()).toMatchObject({ dhwEnabled: false, ecoEnabled: true })
      expect(writes).toEqual(['eco-off', 'dhw-on', 'dhw-off', 'eco-on'])
      expect(eco).toBe(3)
      await expect(access(pending)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      pump.stop()
      vi.unstubAllGlobals()
      await unlink(pending).catch(() => undefined)
      await rmdir(directory)
    }
  })

  it('retries within 15 seconds when Internet is unavailable at boot', async () => {
    vi.useFakeTimers()
    const serial = '0000C3ABC171H120F0001'
    const request = vi.fn()
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { accessToken: 'test-token' } }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: [{ sn: serial, applianceCode: 'test-pump' }] }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: statusFrame(0x0d, 46) }))
    vi.stubGlobal('fetch', request)
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const pump = createHeatPumpMonitor({ ...testClient, HELIOPILOT_ILET_ACCOUNT: 'test', HELIOPILOT_ILET_PASSWORD: 'test', HELIOPILOT_ILET_DEVICE: serial })
    try {
      await vi.advanceTimersByTimeAsync(14_999)
      expect(request).toHaveBeenCalledTimes(1)
      expect(pump.status().status).toBe('unavailable')
      await vi.advanceTimersByTimeAsync(1)
      expect(request).toHaveBeenCalledTimes(4)
      expect(pump.status()).toMatchObject({ status: 'live', tankC: 46 })
    } finally {
      pump.stop()
      warnings.mockRestore()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('checks read-back for both changes and records ownership before enabling DHW', async () => {
    vi.useFakeTimers()
    const serial = '0000C3ABC171H120F0001'
    const requests: string[] = []
    let enabled = false
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/login')) return Response.json({ code: 0, data: { accessToken: 'test-token' } })
      if (url.endsWith('/list')) return Response.json({ code: 0, data: [{ sn: serial, applianceCode: 'test' }] })
      const { command } = JSON.parse(String(init.body))
      if (command.length === 38) {
        requests.push(command)
        enabled = Boolean(Buffer.from(command, 'hex')[11] & 4)
      }
      return Response.json({ code: 0, data: statusFrame(enabled ? 0x0d : 0x09, 30) })
    }))
    const pump = createHeatPumpMonitor({ ...testClient, HELIOPILOT_ILET_ACCOUNT: 'test', HELIOPILOT_ILET_PASSWORD: 'test', HELIOPILOT_ILET_DEVICE: serial })
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(await pump.changeDhw(true, 51, async () => {})).toBe('manual')
      expect(requests).toHaveLength(0)
      expect(await pump.changeDhw(true, 50, async () => { expect(requests).toHaveLength(0) })).toBe('changed')
      expect(pump.status().dhwEnabled).toBe(true)
      expect(await pump.changeDhw(false, 50, async () => { expect(requests).toHaveLength(1) })).toBe('changed')
      expect(pump.status().dhwEnabled).toBe(false)
    } finally {
      pump.stop()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})

it('keeps an account without iLetComfort client parameters inactive', () => {
  const pump = createHeatPumpMonitor({
    HELIOPILOT_ILET_ACCOUNT: 'test', HELIOPILOT_ILET_PASSWORD: 'test', HELIOPILOT_ILET_DEVICE: '0000C3ABC171H120F0001',
  })
  expect(pump.status().status).toBe('invalid-configuration')
})

const testClient = {
  HELIOPILOT_ILET_CLIENT_ID: 'fixture', HELIOPILOT_ILET_CLIENT_SECRET: 'fixture',
  HELIOPILOT_ILET_PASSWORD_KEY: 'fixture', HELIOPILOT_ILET_APP_SECRET: 'fixture',
}

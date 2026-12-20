import type { IncomingMessage, ServerResponse } from 'node:http'
import { open } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import TuyAPI from 'tuyapi'
import { createHeatPumpMonitor } from './iletcomfort.ts'
import { discoverRelay } from './relay-discovery.ts'
import { startTimedRelay } from './relay-pulse.ts'
import { createDhwLease } from './dhw-lease.ts'
import { dhwHours } from './dhw-hours.ts'
import { createHotWaterPause } from './hot-water-pause.ts'

const POLL_MS = 15_000
const STALE_MS = 45_000
const MAX_LOG_BYTES = 2_000_000

async function serveObservations(file: string, response: ServerResponse) {
  try {
    const handle = await open(file, 'r')
    let data: Buffer
    try {
      const metadata = await handle.stat()
      if (!metadata.isFile() || metadata.size > MAX_LOG_BYTES) throw new Error('Invalid observation file')
      const { size } = metadata
      const buffer = Buffer.alloc(size)
      const { bytesRead } = await handle.read(buffer, 0, size, 0)
      data = buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
    response.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    }).end(data)
  } catch {
    response.writeHead(503, { 'Cache-Control': 'no-store' }).end()
  }
}

export function isPrivateIPv4(ip: string) {
  if (!isIPv4(ip)) return false
  const [first, second] = ip.split('.').map(Number)
  return first === 10 || first === 172 && second >= 16 && second <= 31 || first === 192 && second === 168
}

export function createLocalController(env: NodeJS.ProcessEnv = process.env) {
  const heatPump = createHeatPumpMonitor(env)
  const dhw = createDhwLease(env.STATE_DIRECTORY, heatPump.changeDhw)
  const pause = createHotWaterPause(env.STATE_DIRECTORY)
  const hours = dhwHours(env)
  const { HELIOPILOT_RELAY_IP: ip, HELIOPILOT_RELAY_ID: id, HELIOPILOT_RELAY_KEY: key,
    HELIOPILOT_RELAY_PROTOCOL: version = '3.3', HELIOPILOT_RELAY_SWITCH_DP: dp = '1' } = env
  const configured = !!ip && !!id && !!key && isPrivateIPv4(ip) && Buffer.byteLength(key) === 16
    && ['3.1', '3.2', '3.3', '3.4', '3.5'].includes(version) && /^[1-9]\d{0,2}$/.test(dp)
  let reading: { enabled: boolean; at: number } | null = null
  let reachable = false
  let polling = false
  let relayAddress = ip
  let nextDiscoveryAt = 0
  const heatingKey = env.HELIOPILOT_HEATING_KEY
  const arming = env.HELIOPILOT_APPROVED_SETUP_REVISION

  function authorizedPulse(request: IncomingMessage) {
    const token = request.headers.authorization ?? ''
    return !!heatingKey && /^[a-f0-9]{64}$/.test(heatingKey) && !!arming &&
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') &&
      /^Bearer [a-f0-9]{64}$/.test(token) && timingSafeEqual(Buffer.from(token.slice(7)), Buffer.from(heatingKey))
  }

  async function pulseResistance(response: ServerResponse) {
    if (await pause.read()) {
      response.writeHead(409, { 'Cache-Control': 'no-store' }).end()
      return
    }
    const tank = heatPump.status()
    // Use the pump's current DHW setpoint as the upper bound for enabling backup heat.
    if (!configured || dp !== '1' || env.HELIOPILOT_RELAY_COUNTDOWN_DP !== '9' || !relayAddress || !reachable || polling ||
      tank.status !== 'live' || tank.tankC === null || tank.targetC === null || tank.tankC >= tank.targetC - 2) {
      response.writeHead(409, { 'Cache-Control': 'no-store' }).end()
      return
    }

    polling = true
    const relay = new TuyAPI({ ip: relayAddress, id: id!, key: key!, version, issueGetOnConnect: false, issueRefreshOnConnect: false })
    relay.on('error', () => { reachable = false })
    try {
      await relay.connect()
      if (await pause.read()) {
        response.writeHead(409, { 'Cache-Control': 'no-store' }).end()
        return
      }
      const started = await startTimedRelay({
        async read() {
          const value = await relay.get({ schema: true })
          const data = typeof value === 'object' && value !== null ? value.dps : undefined
          return { enabled: data?.[1], seconds: data?.[9] }
        },
        write: (enabled, seconds) => relay.set({ multiple: true, data: { '1': enabled, '9': seconds } }),
      })
      if (started) {
        reading = { enabled: true, at: Date.now() }
        console.info('[HelioPilot] Timed resistance pulse confirmed')
      }
      response.writeHead(started ? 204 : 409, { 'Cache-Control': 'no-store' }).end()
    } catch {
      reachable = false
      response.writeHead(503, { 'Cache-Control': 'no-store' }).end()
    } finally {
      relay.disconnect()
      polling = false
    }
  }

  async function readRelay(address: string) {
    const device = new TuyAPI({ ip: address, id: id!, key: key!, version, issueGetOnConnect: false, issueRefreshOnConnect: false })
    device.on('error', () => { reachable = false })
    try {
      await device.connect()
      const enabled = await device.get({ dps: Number(dp) })
      if (typeof enabled !== 'boolean') {
        reachable = false
        return false
      }
      reading = { enabled, at: Date.now() }
      reachable = true
      return true
    } finally {
      device.disconnect()
    }
  }

  async function stopRelayForPause() {
    if (!configured || !relayAddress || polling) return false
    polling = true
    const relay = new TuyAPI({ ip: relayAddress, id: id!, key: key!, version, issueGetOnConnect: false, issueRefreshOnConnect: false })
    relay.on('error', () => { reachable = false })
    try {
      await relay.connect()
      const state = await relay.get({ dps: Number(dp) })
      if (state !== true && state !== false) return false
      if (state) {
        if (dp === '1' && env.HELIOPILOT_RELAY_COUNTDOWN_DP === '9') {
          await relay.set({ multiple: true, data: { '1': false, '9': 0 } })
        } else await relay.set({ dps: Number(dp), set: false })
        if (await relay.get({ dps: Number(dp) }) !== false) return false
      }
      reading = { enabled: false, at: Date.now() }
      reachable = true
      return true
    } finally { relay.disconnect(); polling = false }
  }

  let stopping = false
  async function finishPause() {
    if (stopping) return
    stopping = true
    try {
      const current = await pause.read()
      if (!current || (current.pumpStopped && current.relayStopped)) return
      const target = heatPump.status().targetC
      const [pump, relay] = await Promise.all([
        !current.pumpStopped && target !== null ? dhw.cancel(target).catch(() => false) : false,
        !current.relayStopped ? stopRelayForPause().catch(() => false) : false,
      ])
      if (pump || relay) await pause.acknowledge(current.until, pump, relay)
    } finally { stopping = false }
  }
  const retryPause = () => { void finishPause().catch(() => {}) }
  const pauseTimer = env.STATE_DIRECTORY ? setInterval(retryPause, POLL_MS) : undefined
  pauseTimer?.unref()
  retryPause()

  async function poll() {
    if (!configured || !relayAddress || polling) return
    polling = true
    try {
      await readRelay(relayAddress)
    } catch {
      reachable = false
      if (Date.now() >= nextDiscoveryAt) {
        nextDiscoveryAt = Date.now() + 30_000
        try {
          const discovered = await discoverRelay(id!, version, isPrivateIPv4)
          if (discovered && discovered !== relayAddress && await readRelay(discovered)) relayAddress = discovered
        } catch { /* A later poll can retry when the network returns. */ }
      }
    } finally {
      polling = false
    }
  }

  let timer: ReturnType<typeof setInterval> | undefined
  if (configured) {
    void poll()
    timer = setInterval(() => { void poll() }, POLL_MS)
    timer.unref()
  }

  return {
    stop() {
      clearInterval(timer)
      heatPump.stop()
      dhw.stop()
      clearInterval(pauseTimer)
    },
    serve(request: IncomingMessage, response: ServerResponse) {
      const path = request.url?.split('?')[0]
      if (path === '/api/internal/hot-water-pause') {
        if (request.method !== 'POST' || !authorizedPulse(request)) {
          response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        const until = Number(request.headers['x-heliopilot-until'])
        const now = Date.now()
        if (!Number.isSafeInteger(until) || until <= now || until > now + 27 * 3_600_000) {
          response.writeHead(400, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        void pause.activate(until).then(state => {
          retryPause()
          response.writeHead(202, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(state))
        }).catch(() => response.writeHead(503, { 'Cache-Control': 'no-store' }).end())
        return true
      }
      if (path === '/api/internal/dhw-eco-current') {
        if (request.method !== 'POST' || !authorizedPulse(request) || env.HELIOPILOT_ECO_WITH_DHW !== '1') {
          response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        void heatPump.applyEcoToActiveDhw().then(result => {
          const status = result === 'applied' ? 204 : result === 'inactive' ? 409 : 503
          response.writeHead(status, { 'Cache-Control': 'no-store' }).end()
        }).catch(() => response.writeHead(503, { 'Cache-Control': 'no-store' }).end())
        return true
      }
      if (path === '/api/internal/dhw') {
        if (request.method !== 'POST' || !authorizedPulse(request) || env.HELIOPILOT_DHW_ENABLED !== '1') {
          response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        const target = Number(request.headers['x-heliopilot-target'])
        const until = Number(request.headers['x-heliopilot-until'])
        if (!Number.isInteger(target) || !Number.isSafeInteger(until) || target <= 0 || target >= 100) {
          response.writeHead(400, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        if (!hours.allows(Date.now()) || !hours.allows(until - 1)) {
          response.writeHead(409, { 'Cache-Control': 'no-store' }).end()
          return true
        }
        void pause.read().then(state => state ? 'rejected' : dhw.run(target, until)).then(result => {
          response.writeHead(result === 'rejected' ? 409 : 204, {
            'Cache-Control': 'no-store', 'X-Heliopilot-DHW-Result': result,
          }).end()
        }).catch(() => {
          response.writeHead(503, { 'Cache-Control': 'no-store' }).end()
        })
        return true
      }
      if (path === '/api/internal/resistance-pulse') {
        if (request.method !== 'POST' || !authorizedPulse(request)) response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
        else void pulseResistance(response).catch(() => {
          if (!response.headersSent) response.writeHead(503, { 'Cache-Control': 'no-store' }).end()
        })
        return true
      }
      if (path === '/api/controller/observations') {
        const file = env.HELIOPILOT_OBSERVATIONS_FILE
        if (request.method !== 'GET') response.writeHead(405, { Allow: 'GET' }).end()
        else if (!file) response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
        else void serveObservations(file, response)
        return true
      }
      if (path !== '/api/controller/status') return false
      if (request.method !== 'GET') {
        response.writeHead(405, { Allow: 'GET' }).end()
        return true
      }
      const live = reachable && reading && Date.now() - reading.at <= STALE_MS
      const status = !configured ? (ip || key || id ? 'invalid-configuration' : 'unconfigured') : live ? 'live' : 'unavailable'
      void pause.read().then(hotWaterPause => {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end(JSON.stringify({ status, enabled: live ? reading?.enabled : null, lastReadAt: reading?.at ?? null,
          heatPump: heatPump.status(), hotWaterPause }))
      }).catch(() => response.writeHead(503, { 'Cache-Control': 'no-store' }).end())
      return true
    },
  }
}

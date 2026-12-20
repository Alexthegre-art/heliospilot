import { createCipheriv, createHash, createHmac, randomInt, randomUUID } from 'node:crypto'
import { open, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HeatPumpReading } from '../src/hardware/controllerStatus.ts'

const ORIGINS = { eu: 'https://eu.dollin.net', us: 'https://us.dollin.net' } as const
const POLL_MS = 60_000
const RETRY_MS = 15_000
const LOGIN_BACKOFF_MS = 5 * POLL_MS
const STALE_MS = 150_000
const BASIC_STATUS_QUERY = 'aa0bc300000000000003012e'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
class ILetComfortError extends Error {
  readonly backOffLogin: boolean
  constructor(message: string, backOffLogin = false) {
    super(message)
    this.backOffLogin = backOffLogin
  }
}

function encryptPassword(password: string, passwordKey: string) {
  const key = sha256(passwordKey)
  const cipher = createCipheriv('aes-128-cbc', key.slice(0, 16), key.slice(16, 32))
  return cipher.update(sha256(password), 'utf8', 'hex') + cipher.final('hex')
}

type Telemetry = Pick<HeatPumpReading, 'tankC' | 'targetC' | 'dhwEnabled'>

function readFrame(value: string) {
  const hex = value.replace(/[\s,]/g, '')
  if (!/^(?:[\da-f]{2})+$/i.test(hex) || hex.length > 512) throw new ILetComfortError('Invalid response encoding')
  const frame = Buffer.from(hex, 'hex')
  if (frame[0] !== 0xaa || frame[2] !== 0xc3 || frame[1] !== frame.length - 1
    || frame.subarray(1).reduce((sum, byte) => sum + byte, 0) % 256 !== 0) {
    throw new ILetComfortError('Invalid KJRH-120F status frame')
  }
  return frame
}

function readBasicBody(value: string) {
  const body = readFrame(value).subarray(10, -1)
  if (body.length < 24 || body[0] !== 1 || ![1, 2, 3].includes(body[4])) {
    throw new ILetComfortError('Invalid KJRH-120F basic status')
  }
  return body
}

function ecoBody(value: string) {
  const frame = readFrame(value)
  const body = frame.subarray(10, -1)
  if (frame[9] !== 3 || body[0] !== 7 || ![6, 7].includes(body.length)) {
    throw new ILetComfortError('Missing complete ECO schedule in the device reply')
  }
  return body
}

function encodeFrame(type: number, body: Buffer) {
  const frame = Buffer.concat([Buffer.from([0xaa, body.length + 10, 0xc3, 0, 0, 0, 0, 0, 0, type]), body, Buffer.alloc(1)])
  frame[frame.length - 1] = -frame.subarray(1, -1).reduce((sum, byte) => sum + byte, 0) & 255
  return frame.toString('hex')
}

export function buildEcoCommand(value: string, enabled: boolean) {
  const body = Buffer.alloc(7)
  ecoBody(value).copy(body)
  body[1] = (body[1] & ~1) | Number(enabled)
  return encodeFrame(2, body)
}

const ECO_QUERY = encodeFrame(3, Buffer.from([7]))

export function decodeHeatPumpStatus(value: string): Telemetry {
  const body = readBasicBody(value)
  if (!(body[2] & 0x04)) return { tankC: null, targetC: null, dhwEnabled: null }
  const target = body[8]
  return {
    tankC: body[22] === 0xff ? null : body.readInt8(22),
    targetC: target >= body[21] && target <= body[20] && target > 0 ? target : null,
    dhwEnabled: Boolean(body[1] & 0x04),
  }
}

/** KJRH-120F basic SET preserves both climate zones and the native temperature settings. */
export function buildDhwCommand(value: string, enabled: boolean) {
  const body = readBasicBody(value)
  if (!(body[2] & 0x04) || body[4] === 1 || body[23] !== 0 || (body[3] & 0x04) || (body[1] & 0x60)) {
    throw new ILetComfortError('DHW control is unavailable in the current equipment state')
  }
  const frame = Buffer.from([0xaa, 18, 0xc3, 0, 0, 0, 0, 0, 0, 2,
    1, (body[1] & 3) | (enabled ? 4 : 0), body[4], body[6], body[7], body[8], body[9], (body[1] >> 3) & 15, 0])
  frame[18] = -frame.subarray(1, -1).reduce((sum, byte) => sum + byte, 0) & 255
  return frame.toString('hex')
}

export function createHeatPumpMonitor(env: NodeJS.ProcessEnv) {
  const { HELIOPILOT_ILET_ACCOUNT: account, HELIOPILOT_ILET_PASSWORD: password,
    HELIOPILOT_ILET_DEVICE: serial, HELIOPILOT_ILET_REGION: region = 'eu' } = env
  const origin = region === 'eu' || region === 'us' ? ORIGINS[region] : undefined
  const { HELIOPILOT_ILET_APP_SECRET: appSecret, HELIOPILOT_ILET_CLIENT_ID: clientId,
    HELIOPILOT_ILET_CLIENT_SECRET: clientSecret, HELIOPILOT_ILET_PASSWORD_KEY: passwordKey } = env
  const configured = Boolean(appSecret && clientId && clientSecret && passwordKey && account && password && origin && /^0000C3[\da-z]{3}171H120F[\da-z]+$/i.test(serial ?? ''))
  const empty = { tankC: null, targetC: null, dhwEnabled: null }
  let reading: (Telemetry & { at: number }) | undefined
  let token = ''
  let applianceCode = ''
  let lastFailure: string | undefined
  let busy = false
  const ecoPolicy = env.HELIOPILOT_ECO_WITH_DHW === '1' && !!env.STATE_DIRECTORY
  const ecoMarker = env.STATE_DIRECTORY && join(env.STATE_DIRECTORY, 'dhw-eco-pending')
  let eco: { enabled: boolean; at: number } | undefined
  let ecoFailure: string | undefined

  async function post(path: string, body: string, headers: Record<string, string>) {
    const response = await fetch(origin + path, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json', language: 'en_US', 'User-Agent': 'iLetComfort/1.6.4', ...headers },
    })
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        token = ''
        applianceCode = ''
      }
      throw new ILetComfortError(`HTTP status ${response.status} at ${path}`, [401, 403, 429].includes(response.status))
    }
    const result = await response.json() as { code?: number | string; data?: unknown }
    const code = Number(result.code)
    if ([14005, 12001].includes(code)) {
      token = ''
      applianceCode = ''
    }
    if (result.code !== 0 && result.code !== '0') {
      throw new ILetComfortError(`Service error ${Number.isInteger(code) ? code : '(no code)'} at ${path}`, Number.isInteger(code))
    }
    return result.data
  }

  function businessRequest(path: string, data: object) {
    const body = JSON.stringify(data)
    return post(path, body, {
      Authorization: `Bearer ${token}`, clientId: clientId!, signatureversion: '2.0',
      signature: createHmac('sha256', clientSecret!).update('POST' + path + body).digest('base64'),
      reqid: randomUUID().replaceAll('-', ''),
    })
  }

  async function login() {
    const stamp = new Date().toISOString().slice(0, 19).replace(/\D/g, '')
    const random = stamp + randomInt(65_536)
    const body = JSON.stringify({ loginAccount: account, password: encryptPassword(password!, passwordKey!), encryptVersion: '1' })
    const data = await post('/v1/user/login', body, {
      random, stamp, src: '20', appid: '8010', clienttype: '2', appvnum: '1.6.4',
      deviceid: sha256('heliopilot-' + serial).slice(0, 32).toUpperCase(),
      sign: createHmac('sha256', appSecret!).update('meicloud' + body + random).digest('hex'),
      reqid: randomUUID().replaceAll('-', ''),
    }) as { accessToken?: unknown } | null
    if (typeof data?.accessToken !== 'string' || !data.accessToken) throw new ILetComfortError('Missing login token')
    token = data.accessToken
  }

  async function send(command: string) {
      if (!token) await login()
      if (!applianceCode) {
        const devices = await businessRequest('/midea/open/business/v1/appliance/list', { queryAuth: true })
        if (!Array.isArray(devices)) throw new ILetComfortError('Invalid device list')
        const device = devices.find(item => [item?.sn, item?.applianceCode].some(value =>
          typeof value === 'string' && value.toUpperCase() === serial!.toUpperCase()))
        if (!device?.applianceCode) throw new ILetComfortError('The configured pump was not shared with this account')
        applianceCode = String(device.applianceCode)
      }
      const value = await businessRequest('/midea/open/business/v1/appliance/control/hexadecimal', { applianceCode, command })
      return value
  }

  async function query() {
      const value = await send(BASIC_STATUS_QUERY)
      if (typeof value !== 'string') throw new ILetComfortError('Missing status payload')
      reading = { ...decodeHeatPumpStatus(value), at: Date.now() }
      return value
  }

  async function queryEco() {
    const data = await send(ECO_QUERY)
    if (typeof data !== 'string') throw new ILetComfortError('Missing ECO status payload')
    const body = ecoBody(data)
    eco = { enabled: Boolean(body[1] & 1), at: Date.now() }
    return { data, body, enabled: eco.enabled }
  }

  async function writeEco(status: Awaited<ReturnType<typeof queryEco>>, enabled: boolean, original?: string) {
    const saved = original ?? status.data
    const settings = ecoBody(saved)
    const sameSchedule = (body: Buffer) => (body[1] & 2) === (settings[1] & 2) &&
      body.subarray(2, 6).equals(settings.subarray(2, 6))
    if (status.enabled === enabled && (!enabled || sameSchedule(status.body))) return
    await send(buildEcoCommand(saved, enabled))
    const confirmed = await queryEco()
    if (confirmed.enabled !== enabled) throw new ILetComfortError('ECO state could not be verified')
    if (!sameSchedule(confirmed.body)) {
      if (enabled) throw new ILetComfortError('ECO is on but its saved schedule could not be verified')
      console.info('[iLetComfort] ECO off confirmed; saved timer will be restored when DHW stops')
      return
    }
    console.info(`[iLetComfort] ECO ${enabled ? 'on' : 'off'} confirmed`)
  }

  async function ecoForDhw(active: boolean | null, adopt = false) {
    if (!ecoMarker || active === null) return
    let tracked = true
    let original: string | undefined
    try {
      const saved = (await readFile(ecoMarker, 'utf8')).trim()
      if (saved !== 'restore-on') {
        ecoBody(saved)
        original = saved
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      tracked = false
    }
    if (!tracked && !ecoPolicy) return
    const status = await queryEco()
    if (adopt && !tracked) {
      await writeFile(ecoMarker, status.data + '\n', { flag: 'wx', mode: 0o600, flush: true })
      if (process.platform === 'linux') {
        const directory = await open(env.STATE_DIRECTORY!, 'r')
        try { await directory.sync() } finally { await directory.close() }
      }
      tracked = true
    }
    if (!tracked) return
    await writeEco(status, !active, active ? undefined : original)
    if (!active) await unlink(ecoMarker)
  }

  async function tryEcoForDhw(active: boolean | null, adopt = false) {
    try {
      await ecoForDhw(active, adopt)
      ecoFailure = undefined
      return true
    } catch (error) {
      const failure = error instanceof ILetComfortError ? error.message : 'ECO read or write failed'
      if (failure !== ecoFailure) console.warn(`[iLetComfort] ${failure}`)
      ecoFailure = failure
      return false
    }
  }

  async function poll() {
    if (busy) return RETRY_MS
    busy = true
    const loggingIn = !token
    try {
      await query()
      if (ecoMarker) await tryEcoForDhw(reading?.dhwEnabled ?? null)
      lastFailure = undefined
      return POLL_MS
    } catch (error) {
      // Transport failures can resolve at the next poll. The last confirmed reading still expires.
      const failure = error instanceof ILetComfortError ? error.message : 'Request timed out or returned an invalid response'
      if (failure !== lastFailure) console.warn(`[iLetComfort] ${failure}`)
      lastFailure = failure
      if (loggingIn && error instanceof ILetComfortError && error.backOffLogin) {
        return LOGIN_BACKOFF_MS
      }
      return RETRY_MS
    } finally { busy = false }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  async function run() {
    const delay = await poll()
    if (!stopped) {
      timer = setTimeout(() => { void run() }, delay)
      timer.unref()
    }
  }
  if (configured) {
    void run()
  }

  return {
    stop: () => { stopped = true; clearTimeout(timer) },
    async applyEcoToActiveDhw() {
      if (!configured || !ecoPolicy || busy) return 'unavailable'
      busy = true
      try {
        const current = decodeHeatPumpStatus(await query())
        if (current.dhwEnabled !== true) return 'inactive'
        return await tryEcoForDhw(true, true) ? 'applied' : 'unavailable'
      } finally { busy = false }
    },
    async changeDhw(enabled: boolean, targetC: number, prepare: () => Promise<void>) {
      if (!configured || busy) return 'busy' as const
      busy = true
      try {
        const fresh = await query()
        const telemetry = decodeHeatPumpStatus(fresh)
        if (telemetry.dhwEnabled === null || telemetry.targetC !== targetC) return 'manual' as const
        if (telemetry.dhwEnabled === enabled) {
          if (!enabled) await tryEcoForDhw(false)
          return 'unchanged' as const
        }
        if (enabled && (telemetry.tankC === null || telemetry.tankC >= targetC - 1)) return 'at-target' as const
        const command = buildDhwCommand(fresh, enabled)
        await prepare()
        if (enabled && ecoPolicy) await tryEcoForDhw(true, true)
        await send(command)
        const confirmed = decodeHeatPumpStatus(await query())
        if (confirmed.dhwEnabled !== enabled || confirmed.targetC !== targetC) throw new ILetComfortError('DHW command not confirmed')
        if (!enabled) await tryEcoForDhw(false)
        return 'changed' as const
      } finally { busy = false }
    },
    status(): HeatPumpReading {
      if (reading && Date.now() - reading.at <= STALE_MS) {
        return { status: 'live', tankC: reading.tankC, targetC: reading.targetC, dhwEnabled: reading.dhwEnabled,
          ...(ecoPolicy && { ecoEnabled: eco && Date.now() - eco.at <= STALE_MS ? eco.enabled : null }) }
      }
      const status = configured ? 'unavailable' : account || password || serial ? 'invalid-configuration' : 'unconfigured'
      return { status, ...empty }
    },
  }
}

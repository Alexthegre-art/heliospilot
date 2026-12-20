import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { signInPage } from './sign-in.mjs'
import { createAdminSetup } from './admin-setup.mjs'
import { createTelemetryLog } from './telemetry-log.mjs'

const expected = process.env.HELIOPILOT_AUTH_SHA256 ?? ''
if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('Remote access credentials are missing')
const credentialDigest = Buffer.from(expected, 'hex')
const sessionKey = readFileSync(join(process.env.CREDENTIALS_DIRECTORY ?? '', 'session.key'))
if (sessionKey.length !== 32) throw new Error('Remote session key must be 32 bytes')

const origin = process.env.HELIOPILOT_PUBLIC_ORIGIN
if (!origin || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) {
  throw new Error('Set HELIOPILOT_PUBLIC_ORIGIN to your HTTPS origin without a trailing slash')
}
const adminSetup = createAdminSetup(process.env.STATE_DIRECTORY, origin)
let plannerStatus = { state: 'setup', checkedAt: Date.now() }
let boxWeather
let planner

function startPlanner() {
  planner = new Worker(new URL('./heating-planner.mjs', import.meta.url), {
    workerData: { directory: process.env.STATE_DIRECTORY },
  })
  planner.on('message', message => {
    if (message.type === 'weather') boxWeather = message
    else plannerStatus = message
  })
  planner.on('error', () => { plannerStatus = { state: 'unavailable', checkedAt: Date.now() } })
  planner.on('exit', () => {
    planner = undefined
    plannerStatus = { state: 'unavailable', checkedAt: Date.now() }
    setTimeout(startPlanner, 60_000).unref()
  })
}
startPlanner()
const recordTelemetry = createTelemetryLog(process.env.STATE_DIRECTORY)
const collectTelemetry = () => { void recordTelemetry().catch(error => console.warn('[HelioPilot telemetry]', error.code ?? error.name)) }
setInterval(collectTelemetry, 60_000).unref()
collectTelemetry()

const dateFile = at => new Date(at).toISOString().slice(0, 10)

async function pauseHotWater(outgoing) {
  const { config } = JSON.parse(await readFile(join(process.env.STATE_DIRECTORY, 'admin-setup.json'), 'utf8'))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: config.location.timeZone, dateStyle: 'short' })
  const now = Date.now()
  const currentDay = today.format(now)
  let low = now, high = now + 26 * 3_600_000
  while (high - low > 1) {
    const midpoint = Math.floor((high + low) / 2)
    if (today.format(midpoint) === currentDay) low = midpoint
    else high = midpoint
  }
  const reply = await fetch('http://127.0.0.1:4173/api/internal/hot-water-pause', {
    method: 'POST', signal: AbortSignal.timeout(6000),
    headers: { Authorization: `Bearer ${process.env.HELIOPILOT_HEATING_KEY ?? ''}`, 'X-Heliopilot-Until': String(high) },
  })
  if (!reply.ok) return outgoing.writeHead(503, { 'Cache-Control': 'no-store' }).end()
  const state = await reply.text()
  planner?.postMessage('hot water paused')
  void collectTelemetry()
  outgoing.writeHead(202, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(state)
}
async function telemetryRows(name) {
  try {
    const file = await readFile(join(process.env.STATE_DIRECTORY, 'telemetry', name), 'utf8')
    return file.split('\n').flatMap(line => {
      try { return [JSON.parse(line)] } catch { return [] }
    })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return []
  }
}

async function decisions() {
  const now = Date.now()
  const days = Array.from({ length: 7 }, (_, index) => dateFile(now - index * 86_400_000))
  const rows = (await Promise.all(days.map(day => telemetryRows(day + '.decisions.jsonl')))).flat()
    .sort((a, b) => b.at - a.at)
  const targets = [...new Set(rows.map(row => row.plan?.targetAt).filter(at => Number.isFinite(at) && at <= now))]
  const readings = new Map()
  await Promise.all([...new Set(targets.map(dateFile))].map(async day => {
    readings.set(day, await telemetryRows(day + '.jsonl'))
  }))
  const outcomes = new Map(targets.map(at => {
    const measured = readings.get(dateFile(at)).find(row => row.at >= at && row.at <= at + 180_000 &&
      Number.isFinite(row.heatPump?.tankC))
    return [at, measured && { at: measured.at, tankC: measured.heatPump.tankC }]
  }))
  return rows.map(row => ({ ...row, outcome: outcomes.get(row.plan?.targetAt) }))
}

async function activity() {
  const now = Date.now()
  const days = [now - 86_400_000, now].map(dateFile)
  const [measurements, commands] = await Promise.all([
    Promise.all(days.map(day => telemetryRows(day + '.jsonl'))),
    Promise.all(days.map(day => telemetryRows(day + '.commands.jsonl'))),
  ])
  const starts = commands.flat().filter(entry => Number.isFinite(entry.confirmedAt))
  const events = commands.flat().map(({ at, device, status, confirmedAt, decisionAt }) =>
    ({ at, device, status, decisionAt, confirmed: Number.isFinite(confirmedAt), kind: 'command' }))
  const previous = { pump: null, relay: null }
  for (const row of measurements.flat()) {
    for (const [device, enabled] of [['pump', row.heatPump?.dhwEnabled], ['relay', row.relay?.enabled]]) {
      if (typeof enabled !== 'boolean') continue
      const last = previous[device]
      if (last !== null && last.enabled !== enabled) {
        const index = enabled ? starts.findLastIndex(start => start.device === device &&
          start.confirmedAt >= Math.max(last.at - 15_000, row.at - 90_000) && start.at <= row.at + 6_000) : -1
        if (index >= 0) starts.splice(index, 1)
        const origin = enabled ? (index >= 0 ? 'heliopilot' : 'unknown') : undefined
        events.push({ at: row.at, device, enabled, origin, tankC: row.heatPump?.tankC, kind: 'reading' })
      }
      previous[device] = { at: row.at, enabled }
    }
  }
  return events.filter(event => event.at >= now - 86_400_000).sort((a, b) => b.at - a.at)
}
const cookieName = '__Host-heliopilot-session'
const sessionSeconds = 90 * 24 * 60 * 60
const refreshSeconds = 30 * 24 * 60 * 60
const loginWindow = 60_000
const maxAttempts = 10
const maxClients = 4096
const failedAttempts = new Map()
let resetAt = 0
const publicAssets = new Set(['/manifest.webmanifest', '/apple-touch-icon.png', '/icon.svg', '/icon-192.png', '/icon-512.png'])
const networkWorker = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  const cachesToRemove = (await caches.keys()).filter(name => name.startsWith('workbox-precache-'));
  await Promise.all(cachesToRemove.map(name => caches.delete(name)));
  await self.clients.claim();
})()));`

function signature(payload) {
  return createHmac('sha256', sessionKey).update(credentialDigest).update(payload).digest('base64url')
}

function getSessionExpiry(cookieHeader) {
  const cookie = (cookieHeader ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(`${cookieName}=`))
  const token = cookie?.slice(cookieName.length + 1) ?? ''
  const match = /^(\d{10}\.[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!match || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(match[1])))) return 0
  return Number(match[1].split('.')[0])
}

function newCookie() {
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds
  const payload = `${expires}.${randomBytes(16).toString('base64url')}`
  return `${cookieName}=${payload}.${signature(payload)}; Path=/; Max-Age=${sessionSeconds}; Secure; HttpOnly; SameSite=Lax`
}

function showSignIn(response, status, message) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    ...(status === 429 ? { 'Retry-After': Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)) } : {}),
  }).end(signInPage(message))
}

async function signIn(incoming, outgoing) {
  if (incoming.headers.origin !== origin || !incoming.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
    outgoing.writeHead(403, { 'Cache-Control': 'no-store' }).end()
    return
  }

  let body = ''
  for await (const chunk of incoming.setEncoding('utf8')) {
    body += chunk
    if (Buffer.byteLength(body) > 4096) {
      outgoing.writeHead(413, { 'Cache-Control': 'no-store', Connection: 'close' }).end()
      return
    }
  }

  const now = Date.now()
  if (now >= resetAt) {
    failedAttempts.clear()
    resetAt = now + loginWindow
  }
  const clientIp = incoming.headers['cf-connecting-ip']
  const client = typeof clientIp === 'string' && isIP(clientIp) &&
    (failedAttempts.has(clientIp) || failedAttempts.size < maxClients) ? clientIp : 'other'
  const failures = failedAttempts.get(client) ?? 0
  if (failures >= maxAttempts) {
    showSignIn(outgoing, 429, 'Πολλές προσπάθειες. Δοκίμασε ξανά σε λίγο.')
    return
  }

  const form = new URLSearchParams(body)
  const user = form.get('username') ?? ''
  const pass = form.get('password') ?? ''
  const authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
  const digest = createHash('sha256').update(authorization).digest()
  if (user.includes(':') || !timingSafeEqual(digest, credentialDigest)) {
    failedAttempts.set(client, failures + 1)
    outgoing.writeHead(303, { Location: '/?signin=failed', 'Cache-Control': 'no-store' }).end()
    return
  }

  failedAttempts.delete(client)
  outgoing.writeHead(303, { Location: '/', 'Cache-Control': 'no-store', 'Set-Cookie': newCookie() }).end()
}

const hopByHopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']

function endToEndHeaders(headers) {
  const outgoing = { ...headers }
  const nominated = (headers.connection ?? '').split(',').map(name => name.trim().toLowerCase())
  for (const name of [...hopByHopHeaders, ...nominated]) delete outgoing[name]
  return outgoing
}

createServer({ requestTimeout: 15_000 }, (incoming, outgoing) => {
  const path = incoming.url ?? '/'
  if (!path.startsWith('/') || path.startsWith('//')) {
    outgoing.writeHead(400, { 'Cache-Control': 'no-store' }).end()
    return
  }

  if (incoming.headers['x-forwarded-proto'] !== 'https') {
    outgoing.writeHead(308, {
      Location: `${origin}${path}`,
      'Cache-Control': 'no-store',
    }).end()
    return
  }

  const pathname = path.split('?')[0]
  if (pathname.startsWith('/api/internal/')) {
    outgoing.writeHead(404, { 'Cache-Control': 'no-store' }).end()
    return
  }
  const readOnly = incoming.method === 'GET' || incoming.method === 'HEAD'
  if (pathname === '/auth/session' && incoming.method === 'POST') {
    void signIn(incoming, outgoing).catch(() => {
      if (outgoing.headersSent) outgoing.destroy()
      else outgoing.writeHead(400, { 'Cache-Control': 'no-store' }).end()
    })
    return
  }

  if (readOnly && pathname === '/sw.js') {
    outgoing.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(networkWorker)
    return
  }

  const publicAsset = readOnly && publicAssets.has(pathname)
  const remaining = getSessionExpiry(incoming.headers.cookie) - Math.floor(Date.now() / 1000)
  if (!publicAsset && remaining <= 0) {
    if (readOnly && (pathname === '/' || pathname === '/index.html')) {
      const failed = new URLSearchParams(path.split('?')[1]).get('signin') === 'failed'
      showSignIn(outgoing, 401, failed ? 'Ο χρήστης ή ο κωδικός είναι λάθος.' : '')
    } else {
      outgoing.writeHead(401, { 'Cache-Control': 'no-store' }).end('HelioPilot sign-in required')
    }
    return
  }

  if (!publicAsset && remaining < refreshSeconds && readOnly && pathname === '/') {
    outgoing.setHeader('Set-Cookie', newCookie())
  }

  if (pathname === '/api/admin/hot-water-pause') {
    if (incoming.method !== 'POST' || incoming.headers.origin !== origin || incoming.headers['content-type'] !== 'application/json') {
      outgoing.writeHead(403, { 'Cache-Control': 'no-store' }).end()
      return
    }
    void pauseHotWater(outgoing).catch(() => outgoing.writeHead(503, { 'Cache-Control': 'no-store' }).end())
    return
  }

  if (pathname === '/api/admin/setup') {
    void adminSetup(incoming, outgoing).then(() => {
      if (incoming.method === 'PUT' && outgoing.statusCode === 200) {
        collectTelemetry()
        planner?.postMessage('setup changed')
      }
    }).catch(() => {
      if (outgoing.headersSent) outgoing.destroy()
      else outgoing.writeHead(500, { 'Cache-Control': 'no-store' }).end('Admin setup is unavailable')
    })
    return
  }

  if ((pathname === '/api/admin/activity' || pathname === '/api/admin/decisions') && incoming.method === 'GET') {
    const history = pathname === '/api/admin/activity' ? activity : decisions
    void history().then(events => {
      outgoing.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(events))
    }).catch(() => outgoing.writeHead(503, { 'Cache-Control': 'no-store' }).end())
    return
  }

  if (pathname === '/api/admin/weather' && incoming.method === 'GET') {
    const forecast = boxWeather?.forecast
    const available = forecast?.updatedAt && Date.now() - forecast.updatedAt <= 6 * 3_600_000
    outgoing.writeHead(available ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(available ? { request: boxWeather.request, forecast } : { forecast: null }))
    return
  }

  if (pathname === '/api/admin/heating-plan' && incoming.method === 'GET') {
    const status = Date.now() - plannerStatus.checkedAt > 180_000
      ? { state: 'unavailable', checkedAt: plannerStatus.checkedAt } : plannerStatus
    outgoing.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(status))
    return
  }

  const headers = endToEndHeaders(incoming.headers)
  delete headers.authorization
  delete headers.cookie
  headers.host = '127.0.0.1:4173'

  const upstream = request({ hostname: '127.0.0.1', port: 4173, path, method: incoming.method, headers }, response => {
    outgoing.writeHead(response.statusCode ?? 502, {
      ...endToEndHeaders(response.headers),
      'cache-control': 'private, no-store',
    })
    response.on('error', () => outgoing.destroy())
    response.pipe(outgoing)
  })

  upstream.on('error', () => {
    if (outgoing.headersSent) outgoing.destroy()
    else outgoing.writeHead(502, { 'Cache-Control': 'no-store' }).end('HelioPilot is unavailable')
  })
  outgoing.once('close', () => upstream.destroy())
  incoming.pipe(upstream)
}).listen(4180, '127.0.0.1')

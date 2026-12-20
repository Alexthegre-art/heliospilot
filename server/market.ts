import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import type { WholesaleRates } from '../src/core/cost'

const ENDPOINT = 'https://api.energy-charts.info/price'
const ALLOWED_ZONES = new Set(['GR', 'DE-LU', 'FR', 'IT-North', 'AT', 'BE', 'CH', 'CZ', 'DK1', 'DK2', 'ES', 'FI', 'HU', 'NL', 'PL', 'PT', 'RO', 'SE1', 'SE2', 'SE3', 'SE4'])
const QUARTER_MS = 900_000
const TIMEOUT_MS = 7_000
const CACHE_MS = 20 * 60_000
const MAX_RANGE_MS = 4 * 86_400_000
const PRIVATE_USE_HEADLINE = 'The data provided herein is for private and internal use only'
const cache = new Map<string, WholesaleRates>()
const pending = new Map<string, Promise<WholesaleRates>>()
let retryAt = 0

export function normalizeMarketPrices(payload: unknown, from: number, to: number): WholesaleRates['intervals'] {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid provider response')
  const { price, unix_seconds: seconds, unit, license_info: license } = payload as Record<string, unknown>
  if (!Array.isArray(price) || !Array.isArray(seconds) || price.length !== seconds.length || price.length < 2 || price.length > 800
    || unit !== 'EUR / MWh' || typeof license !== 'string'
    || !(license.startsWith(PRIVATE_USE_HEADLINE) || /CC BY 4\.0|creativecommons\.org\/licenses\/by\/4\.0/i.test(license))) {
    throw new Error('Unexpected units, data shape or source terms')
  }
  const minutes = seconds.reduce<number>((resolution, second, index) => {
    if (typeof second !== 'number' || !Number.isSafeInteger(second) || second % 60 !== 0) throw new Error('Invalid timestamp')
    if (index && second <= seconds[index - 1]) throw new Error('Nonchronological market data')
    return index ? Math.min(resolution, (second - seconds[index - 1]) / 60) : resolution
  }, Infinity)
  if (![15, 30, 60].includes(minutes)) throw new Error('Unexpected market interval')
  return seconds.flatMap((second, index) => {
    const rate = price[index]
    const startAt = Math.max(second * 1000, from)
    const endAt = Math.min(second * 1000 + minutes * 60_000, to)
    if (endAt <= startAt || rate === null) return []
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < -10_000 || rate > 10_000) throw new Error('Market price out of range')
    return [{ startAt, endAt, rateEURPerKWh: rate / 1000 }]
  })
}

async function loadPrices(biddingZone: string, startAt: number, endAt: number): Promise<WholesaleRates> {
  const upstream = new URL(ENDPOINT)
  // Request one preceding interval so a query beginning mid-hour can include that rate.
  upstream.searchParams.set('bzn', biddingZone)
  upstream.searchParams.set('start', new Date(startAt - 3_600_000).toISOString())
  upstream.searchParams.set('end', new Date(endAt).toISOString())
  const response = await fetch(upstream, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 429) {
    const wait = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
    retryAt = Date.now() + Math.max(60_000, Number.isFinite(wait) ? wait * 1000 : 0)
  }
  if (!response.ok) throw new Error('No wholesale data from provider')
  const raw = await response.text()
  if (raw.length > 200_000) throw new Error('Unexpected response size')
  const intervals = normalizeMarketPrices(JSON.parse(raw), startAt, endAt)
  if (!intervals.length) throw new Error('No published prices in the requested period')
  return {
    biddingZone, intervals, retrievedAt: Date.now(), sourceURL: 'https://www.energy-charts.info/',
    licenseURL: 'https://api.energy-charts.info/#/prices/price_price_get',
  }
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}

function fromLoopback(request: IncomingMessage) {
  const peer = request.socket.remoteAddress
  const host = request.headers.host ?? ''
  return (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')
    && /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)
    && !request.headers['x-forwarded-host'] && !request.headers.forwarded
    && request.headers['sec-fetch-site'] !== 'cross-site'
    && (!request.headers.origin || request.headers.origin === `http://${host}` || request.headers.origin === `https://${host}`)
}

export function serveMarketTariff(request: IncomingMessage, response: ServerResponse, next: () => void) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.pathname !== '/api/tariff/wholesale') return next()
  if (request.method !== 'GET') return send(response, 405, { error: 'method-not-allowed' })
  if (!fromLoopback(request)) return send(response, 403, { error: 'private-local-use-only' })
  const biddingZone = url.searchParams.get('zone') ?? ''
  const rawStart = Number(url.searchParams.get('start'))
  const rawEnd = Number(url.searchParams.get('end'))
  if (!ALLOWED_ZONES.has(biddingZone) || !Number.isSafeInteger(rawStart) || !Number.isSafeInteger(rawEnd)
    || rawStart < Date.UTC(2015, 0) || rawEnd > Date.now() + 4 * 86_400_000
    || rawEnd <= rawStart || rawEnd - rawStart > MAX_RANGE_MS) return send(response, 400, { error: 'invalid-market-query' })
  const startAt = Math.floor(rawStart / QUARTER_MS) * QUARTER_MS
  const endAt = Math.ceil(rawEnd / QUARTER_MS) * QUARTER_MS
  const key = `${biddingZone}:${startAt}:${endAt}`
  const cached = cache.get(key)
  if (cached && Date.now() - cached.retrievedAt < CACHE_MS) return send(response, 200, cached)
  if (Date.now() < retryAt) return send(response, 503, { error: 'market-provider-throttled' })
  let task = pending.get(key)
  if (!task) {
    if (pending.size >= 4) return send(response, 503, { error: 'market-requests-in-progress' })
    task = loadPrices(biddingZone, startAt, endAt).then((rates) => {
      if (cache.size >= 48) cache.delete(cache.keys().next().value!)
      cache.set(key, rates)
      return rates
    }).finally(() => pending.delete(key))
    pending.set(key, task)
  }
  void task.then((rates) => send(response, 200, rates), () => send(response, 503, { error: 'market-prices-unavailable' }))
}

export function marketTariffPlugin(): Plugin {
  return {
    name: 'heliopilot-market-tariff',
    configureServer(server) { server.middlewares.use(serveMarketTariff) },
    configurePreviewServer(server) { server.middlewares.use(serveMarketTariff) },
  }
}

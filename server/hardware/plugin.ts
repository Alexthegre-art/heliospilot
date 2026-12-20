import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { extractText, getDocumentProxy } from 'unpdf'
import type { HardwareCandidate, HardwarePerformancePoint, HardwareProfile, HardwareSpecifications } from '../../src/hardware/types.ts'
import { extractHplib, HPLIB_URL, manufacturerCandidates, normalize, PANASONIC_DATASHEET, parseHplib, searchCatalog } from './catalog.ts'
import type { CatalogEntry, ExtractedHardware } from './catalog.ts'
import { extractKeymarkPanasonic, extractPanasonicPdf, KEYMARK_PANASONIC_09 } from './documents.ts'

const DAY = 86_400_000
let catalog: { entries: CatalogEntry[]; at: number } | undefined
let catalogPending: Promise<CatalogEntry[]> | undefined
let catalogRetry = 0
let pdfCache: Promise<string[]> | undefined
const profiles = new Map<string, { profile: HardwareProfile; at: number }>()
const pending = new Map<string, Promise<HardwareProfile | null>>()
const requests = new Map<string, { count: number; until: number }>()

async function download(url: string, maximumBytes: number, accept: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(7000), redirect: 'error', headers: { accept } })
  if (!response.ok || !response.body) throw new Error('Public reference unavailable')
  if (Number(response.headers.get('content-length')) > maximumBytes) throw new Error('Reference exceeds size limit')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximumBytes) throw new Error('Reference exceeds size limit')
      chunks.push(value)
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

function getCatalog() {
  const now = Date.now()
  if (catalog && now - catalog.at < DAY || now < catalogRetry) return Promise.resolve(catalog?.entries ?? [])
  catalogPending ??= download(HPLIB_URL, 12_000_000, 'text/csv')
    .then((data) => {
      const entries = parseHplib(new TextDecoder().decode(data))
      if (!entries.length) throw new Error('No catalog data')
      catalog = { entries, at: Date.now() }
      return entries
    })
    .catch(() => {
      catalogRetry = Date.now() + 60_000
      return catalog?.entries ?? []
    }).finally(() => { catalogPending = undefined })
  return catalogPending
}

function manufacturerPdf(refresh: boolean) {
  if (refresh) pdfCache = undefined
  pdfCache ??= download(PANASONIC_DATASHEET, 11_000_000, 'application/pdf')
    .then(async (bytes) => {
      const document = await getDocumentProxy(bytes)
      try {
        return (await extractText(document, { mergePages: false })).text
      } finally {
        await document.cleanup()
      }
    }).catch((error: unknown) => {
      pdfCache = undefined
      throw error
    })
  return pdfCache
}

const fields = [
  'ratedOutputKW', 'ratedInputKW', 'minInputKW', 'maxInputKW', 'minOutputKW', 'maxOutputKW', 'minOutdoorC',
  'maxOutdoorC', 'maxWaterC', 'minOnMinutes', 'minOffMinutes', 'standbyInputKW', 'separateAuxInputKW',
  'builtInHeaterKW', 'scop', 'efficiencyClass', 'modulation', 'defrost', 'domesticHotWater', 'operatingRestrictions',
] as const satisfies readonly (keyof HardwareSpecifications)[]

export function mergeHardware(candidate: HardwareCandidate, references: ExtractedHardware[], retrievedAt: string): HardwareProfile {
  const ordered = [...references].sort((a, b) => priority(a.source.kind) - priority(b.source.kind))
  const specs: HardwareSpecifications = {}
  const conflicts: NonNullable<HardwareProfile['conflicts']> = []
  for (const field of fields) {
    const values = ordered.flatMap((item) => item.specs[field] ?? [])
    const value = values[0]
    if (!value) continue
    Object.assign(specs, { [field]: value })
    for (const other of values.slice(1)) {
      if (value.condition === other.condition && value.value !== other.value) {
        conflicts.push({ field, acceptedSourceId: value.sourceId, alternativeSourceId: other.sourceId, acceptedValue: value.value, alternativeValue: other.value })
      }
    }
  }
  const points = new Map<string, HardwarePerformancePoint>()
  for (const point of ordered.flatMap((source) => source.points)) {
    const key = `${point.outdoorC}:${point.waterC}`
    const old = points.get(key)
    if (!old || old.method === 'regression' && point.method === 'published') points.set(key, point)
  }
  const hasPublished = [...points.values()].some((point) => point.method === 'published' && point.sourceId !== 'hplib')
  const missing = fields.filter((field) => !specs[field])
  const assumptions: string[] = []
  if (!specs.minOnMinutes || !specs.minOffMinutes || !specs.maxOutdoorC || !specs.maxWaterC) assumptions.push(
    'Some operating limits are unavailable. The simulator uses conservative bounds for those limits.',
  )
  if ([...points.values()].some((point) => point.method === 'regression')) assumptions.push(
    'HPLib model fits contribute estimated operating points. Published test points take precedence.',
  )
  if (specs.modulation?.value === 'inverter' && !specs.minOutputKW) assumptions.push(
    'Part-load bounds are unavailable. Only full requested output is scheduled.',
  )
  if (!points.size) assumptions.push('No supported operating points were found. Heat-pump operation is excluded from estimates.')
  return {
    ...candidate, sourceUrl: ordered[0]?.source.url ?? candidate.sourceUrl, specs, points: [...points.values()],
    sources: ordered.map(({ source }) => source), retrievedAt, confidence: hasPublished ? 'high' : points.size ? 'medium' : 'low',
    missing, assumptions, conflicts,
  }
}

function priority(kind: ExtractedHardware['source']['kind']) {
  return { manufacturer: 0, certificate: 1, registry: 2, research: 3 }[kind]
}

async function research(id: string, refresh: boolean) {
  const official = manufacturerCandidates.find((candidate) => candidate.id === id)
  const entries = await getCatalog()
  const entry = entries.find(({ candidate }) => candidate.id === id || (official
    && normalize(candidate.manufacturer) === normalize(official.manufacturer) && normalize(candidate.model) === normalize(official.model)))
  const candidate = official ?? entry?.candidate
  if (!candidate) return null
  const retrievedAt = new Date().toISOString()
  const sources: ExtractedHardware[] = entry ? [extractHplib(entry, retrievedAt)] : []
  if (official) {
    const results = await Promise.allSettled([
      manufacturerPdf(refresh).then((pages) => extractPanasonicPdf(pages, official, PANASONIC_DATASHEET, retrievedAt)),
      official.id.endsWith('09j3e5') ? download(KEYMARK_PANASONIC_09, 3_000_000, 'text/html')
        .then((bytes) => extractKeymarkPanasonic(new TextDecoder().decode(bytes), official, retrievedAt)) : Promise.resolve(null),
    ])
    for (const result of results) if (result.status === 'fulfilled' && result.value) sources.push(result.value)
  }
  if (!sources.length) throw new Error('Equipment sources are temporarily unavailable')
  return mergeHardware(candidate, sources, retrievedAt)
}

function reply(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}

function requestLimit(request: IncomingMessage) {
  const now = Date.now()
  const peer = request.socket.remoteAddress ?? 'unknown'
  if (requests.size >= 300) for (const [key, rate] of requests) if (rate.until <= now) requests.delete(key)
  const rate = requests.get(peer)
  if (rate && rate.until > now) return ++rate.count <= 90
  if (requests.size >= 300 && !rate) return false
  requests.set(peer, { count: 1, until: now + 60_000 })
  return true
}

export function serveHardwareResearch(request: IncomingMessage, response: ServerResponse, next: () => void) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (!url.pathname.startsWith('/api/hardware/')) return next()
  if (request.method !== 'GET') return reply(response, 405, { error: 'method-not-allowed' })
  if (!requestLimit(request)) return reply(response, 429, { error: 'try-later' })
  if (url.pathname === '/api/hardware/search') {
    const query = url.searchParams.get('q')?.trim() ?? ''
    if (query.length < 3 || query.length > 100) return reply(response, 400, { error: 'invalid-model-query' })
    void getCatalog().then((entries) => {
      const matches = searchCatalog(query, [...manufacturerCandidates, ...entries.map(({ candidate }) => candidate)])
      reply(response, entries.length || matches.length ? 200 : 503, matches)
    })
    return
  }
  if (url.pathname !== '/api/hardware/profile') return reply(response, 404, { error: 'unknown-route' })
  const id = url.searchParams.get('id') ?? ''
  if (!/^(?:hplib-[0-9a-f]{20}|panasonic-wh-mdc(?:05|07|09)j3e5)$/.test(id)) return reply(response, 400, { error: 'invalid-model-id' })
  const refresh = url.searchParams.get('refresh') === '1'
  const existing = profiles.get(id)
  const age = Date.now() - (existing?.at ?? 0)
  if (existing && age < (refresh ? 60_000 : 30 * DAY)) return reply(response, 200, existing.profile)
  let task = pending.get(id)
  if (!task) {
    if (pending.size >= 4) return reply(response, 503, { error: 'research-busy' })
    task = research(id, refresh).then((profile) => {
      if (profile) {
        if (profiles.size >= 256) profiles.delete(profiles.keys().next().value!)
        profiles.set(id, { profile, at: Date.now() })
      }
      return profile
    }).finally(() => pending.delete(id))
    pending.set(id, task)
  }
  void task.then((profile) => reply(response, profile ? 200 : 404, profile ?? { error: 'model-not-found' }),
    () => reply(response, existing ? 200 : 503, existing?.profile ?? { error: 'research-unavailable' }))
}

export function hardwareResearchPlugin(): Plugin {
  return {
    name: 'heliopilot-hardware-research',
    configureServer(server) { server.middlewares.use(serveHardwareResearch) },
    configurePreviewServer(server) { server.middlewares.use(serveHardwareResearch) },
  }
}

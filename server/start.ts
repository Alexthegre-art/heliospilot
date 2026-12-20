import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveHardwareResearch } from './hardware/plugin.ts'
import { serveMarketTariff } from './market.ts'
import { createLocalController } from './controller.ts'

const root = fileURLToPath(new URL('../dist/', import.meta.url)).replace(/[\\/]$/, '')
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}
const port = Number(process.env.HELIOPILOT_PORT ?? 4173)
const host = process.env.HELIOPILOT_HOST ?? '127.0.0.1'

await stat(resolve(root, 'index.html'))
const controller = createLocalController()
const server = createServer((request, response) => {
  if (controller.serve(request, response)) return
  async function staticFile() {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return }
      const url = new URL(request.url ?? '/', 'http://localhost')
      const pathname = decodeURIComponent(url.pathname)
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!file.startsWith(root + sep) || pathname.startsWith('/api/')) { response.writeHead(404).end(); return }
      const metadata = await stat(file)
      if (!metadata.isFile()) { response.writeHead(404).end(); return }
      response.writeHead(200, {
        'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
        'Content-Length': metadata.size,
        'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      })
      if (request.method === 'HEAD') response.end()
      else createReadStream(file).on('error', () => response.destroy()).pipe(response)
    } catch {
      response.writeHead(404).end()
    }
  }
  try {
    serveHardwareResearch(request, response, () => serveMarketTariff(request, response, () => { void staticFile() }))
  } catch {
    response.writeHead(400).end()
  }
}).listen(port, host, () => process.stdout.write(`HelioPilot is running at http://${host}:${port}/\n`))
server.on('close', controller.stop)

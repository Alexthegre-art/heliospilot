import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const empty = { revision: '0', config: null }
const limit = 2 * 1024 * 1024
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const numbers = (value, fields) => record(value) && fields.split(' ').every(field => Number.isFinite(value[field]))
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const window = value => record(value) && typeof value.id === 'string' && Array.isArray(value.days) &&
  value.days.every(day => Number.isInteger(day) && day >= 0 && day <= 6) &&
  typeof value.start === 'string' && clock.test(value.start) &&
  typeof value.end === 'string' && (clock.test(value.end) || value.end === '24:00')

function validConfig(config) {
  if (!record(config)) return false
  const { location, tank, solar, heatPump, resistance, household, tariff, preference, weatherWeights, conventional } = config
  if (!numbers(location, 'latitude longitude') || typeof location.name !== 'string' || typeof location.timeZone !== 'string') return false
  try { new Intl.DateTimeFormat('en', { timeZone: location.timeZone }) } catch { return false }
  return numbers(tank, 'capacityL upperFraction insulationWK mixingWK inletC maxC roomC') &&
    tank.capacityL > 0 && tank.upperFraction > 0 && tank.upperFraction < 1 && tank.maxC > tank.inletC &&
    numbers(solar, 'areaM2 tiltDeg azimuthDeg eta0 a1 a2 shading') && typeof solar.enabled === 'boolean' &&
    ['flatPlate', 'evacuatedTube'].includes(solar.type) &&
    numbers(heatPump, 'nominalInputKW nominalOutputKW maxOutputKW minOutdoorC maxOutdoorC maxWaterC minOnMinutes minOffMinutes startupFactor defrostFactor') &&
    typeof heatPump.enabled === 'boolean' && Array.isArray(heatPump.copCurve) &&
    heatPump.copCurve.every(point => numbers(point, 'liftC cop')) &&
    numbers(resistance, 'powerKW') && typeof resistance.enabled === 'boolean' &&
    numbers(household, 'people showersPerPerson showerMinutes flowLPerMinute showerC guests') &&
    ['home', 'away', 'holiday'].includes(household.mode) && Array.isArray(household.windows) &&
    household.windows.every(value => window(value) && (value.targetC === undefined || Number.isFinite(value.targetC))) &&
    numbers(tariff, 'baseEURPerKWh') && Array.isArray(tariff.bands) &&
    tariff.bands.every(value => window(value) && Number.isFinite(value.rateEURPerKWh)) &&
    (tariff.intervals === undefined || (Array.isArray(tariff.intervals) &&
      tariff.intervals.every(value => numbers(value, 'startAt endAt rateEURPerKWh')))) &&
    ['efficiency', 'cost', 'balanced', 'availability'].includes(preference) && record(weatherWeights) &&
    Object.values(weatherWeights).every(Number.isFinite) &&
    (conventional === undefined || (numbers(conventional, 'leadMinutes hysteresisC') && ['thermostat', 'timer'].includes(conventional.mode)))
}

function reply(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(value))
}

export function createAdminSetup(directory, origin) {
  if (!directory) throw new Error('Persistent admin setup directory is missing')
  const file = join(directory, 'admin-setup.json')
  const temporary = join(directory, '.admin-setup.tmp')
  const read = () => {
    try { return JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
      if (error.code === 'ENOENT') return empty
      throw error
    }
  }

  return async (request, response) => {
    if (request.method === 'GET') return reply(response, 200, read())
    if (request.method !== 'PUT') return reply(response, 405, { error: 'method' })
    if (request.headers.origin !== origin || !request.headers['content-type']?.startsWith('application/json')) {
      return reply(response, 403, { error: 'origin' })
    }
    if (Number(request.headers['content-length']) > limit) return reply(response, 413, { error: 'size' })

    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > limit) return reply(response, 413, { error: 'size' })
      chunks.push(chunk)
    }
    let config
    try { config = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
      return reply(response, 400, { error: 'invalid' })
    }
    if (!validConfig(config)) return reply(response, 400, { error: 'config' })
    if (request.headers['if-match'] !== `"${read().revision}"`) return reply(response, 412, { error: 'changed' })

    const setup = { revision: randomUUID(), config }
    writeFileSync(temporary, JSON.stringify(setup), { mode: 0o600, flush: true })
    renameSync(temporary, file)
    if (process.platform === 'linux') {
      const handle = openSync(directory, 'r')
      try { fsyncSync(handle) } finally { closeSync(handle) }
    }
    return reply(response, 200, setup)
  }
}

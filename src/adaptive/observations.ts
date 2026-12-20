import { importNumber, importTimestamp, readRecords } from '../core/importData'

export type ObservationSource = 'simulated' | 'imported' | 'measured'

/** Intervals use UTC epoch milliseconds and energy totals, rather than instantaneous kW. */
export interface Observation {
  startAt: number
  endAt: number
  upperStartC: number
  lowerStartC?: number
  upperEndC: number
  lowerEndC?: number
  outdoorC: number
  tiltedWm2: number
  drawL: number
  heatPumpMinutes: number
  resistanceMinutes: number
  roomC?: number
  humidityPct?: number
  heatPumpElectricityKWh?: number
  resistanceElectricityKWh?: number
  heatPumpStarts?: boolean
}

function optionalNumber(value: unknown, min: number, max: number) {
  return value === undefined || value === null || value === '' ? undefined : importNumber(value, min, max)
}

function optionalBoolean(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  throw new Error('Use true or false for heatPumpStarts')
}

export function normalizeObservation(row: Record<string, unknown>): Observation {
  const startAt = importTimestamp(row.startAt)
  const endAt = importTimestamp(row.endAt)
  const minutes = (endAt - startAt) / 60_000
  if (minutes < 5 || minutes > 120) throw new Error('Observation intervals must last between 5 and 120 minutes')
  const values = {
    startAt, endAt,
    upperStartC: importNumber(row.upperStartC, 0, 100),
    lowerStartC: optionalNumber(row.lowerStartC, 0, 100),
    upperEndC: importNumber(row.upperEndC, 0, 100),
    lowerEndC: optionalNumber(row.lowerEndC, 0, 100),
    outdoorC: importNumber(row.outdoorC, -60, 65),
    tiltedWm2: importNumber(row.tiltedWm2, 0, 1600),
    drawL: importNumber(row.drawL, 0, 5000),
    heatPumpMinutes: importNumber(row.heatPumpMinutes, 0, minutes),
    resistanceMinutes: importNumber(row.resistanceMinutes, 0, minutes),
    roomC: optionalNumber(row.roomC, -20, 70),
    humidityPct: optionalNumber(row.humidityPct, 0, 100),
    heatPumpElectricityKWh: optionalNumber(row.heatPumpElectricityKWh, 0, 100),
    resistanceElectricityKWh: optionalNumber(row.resistanceElectricityKWh, 0, 100),
    heatPumpStarts: optionalBoolean(row.heatPumpStarts),
  }
  if ((values.lowerStartC === undefined) !== (values.lowerEndC === undefined)) throw new Error('Provide both lower tank readings or leave both empty')
  if ((values.lowerStartC ?? 0) > values.upperStartC + 2 || (values.lowerEndC ?? 0) > values.upperEndC + 2) {
    throw new Error('Tank layer readings are inconsistent')
  }
  return values
}

/** Uploads have no authority to assign themselves a measured origin. The importing caller selects source. */
export function parseObservationFile(text: string): Observation[] {
  const rows = readRecords(text).map((row, index) => {
    try { return normalizeObservation(row) }
    catch (error) { throw new Error(`Observation row ${index + 1}: ${error instanceof Error ? error.message : 'Invalid sample'}`) }
  }).sort((left, right) => left.startAt - right.startAt)
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index].startAt < rows[index - 1].endAt) throw new Error('Observation intervals overlap')
  }
  return rows
}

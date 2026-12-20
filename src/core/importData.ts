const MAX_FILE_CHARS = 2_000_000
const MAX_ROWS = 20_000
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i

type ImportRecord = Record<string, unknown>

function splitCSV(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (character === ',' && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += character
    }
  }
  if (quoted) throw new Error('Unclosed quote in CSV')
  cells.push(cell.trim())
  return cells
}

export function readRecords(text: string): ImportRecord[] {
  if (text.length > MAX_FILE_CHARS) throw new Error('File exceeds the import limit')
  const source = text.trim()
  if (!source) throw new Error('No rows to import')
  let rows: unknown
  if (source.startsWith('[') || source.startsWith('{')) {
    rows = JSON.parse(source)
  } else {
    const [headline, ...lines] = source.split(/\r?\n/).filter((line) => line.trim())
    const header = splitCSV(headline)
    if (header.some((key) => !key) || new Set(header).size !== header.length) throw new Error('Invalid CSV headers')
    if (lines.length > MAX_ROWS) throw new Error('Too many rows to import')
    rows = lines.map((line) => {
      const cells = splitCSV(line)
      if (cells.length !== header.length) throw new Error('CSV row length does not match the header')
      return Object.fromEntries(header.map((key, index) => [key, cells[index]]))
    })
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) throw new Error('Expected a non-empty array of rows')
  if (rows.some((row) => row === null || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid data row')
  return rows as ImportRecord[]
}

export function importTimestamp(value: unknown): number {
  const numeric = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  const at = typeof numeric === 'number' ? numeric : typeof numeric === 'string' && UTC_TIMESTAMP.test(numeric) ? Date.parse(numeric) : NaN
  if (!Number.isSafeInteger(at) || at < Date.UTC(1970, 0, 1) || at >= Date.UTC(2200, 0, 1)) {
    throw new Error('Use an ISO timestamp with an explicit UTC offset or epoch milliseconds')
  }
  return at
}

export function importNumber(value: unknown, min: number, max: number): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) throw new Error('Missing or out-of-range value')
  return numeric
}

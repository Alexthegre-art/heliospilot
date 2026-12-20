import type { HardwareCandidate, HardwarePerformancePoint, HardwareSpecifications } from '../../src/hardware/types.ts'
import { normalize, numberIn, sourced, type ExtractedHardware } from './catalog.ts'

export const KEYMARK_PANASONIC_09 = 'https://www.heatpumpkeymark.com/en/?cHash=a9bba24f16c9d57722d6b978352a8e8e&tx_pskeymark_frontend%5Baction%5D=showSubtype&tx_pskeymark_frontend%5Bcontroller%5D=Frontend&tx_pskeymark_frontend%5Bsubtype%5D=6889&type=109126'

const text = (value: string) => value.replace(/<[^>]*>/g, ' ')
  .replace(/&(?:nbsp|#160);/gi, ' ').replace(/&(?:deg|#176);/gi, '°').replace(/&(?:minus|#8722);/gi, '−')
  .replace(/\s+/g, ' ').trim()

const singleNumber = (value: string) => numberIn(text(value).replace(/\s*(?:kW|W)$/i, ''))

export function extractKeymarkPanasonic(html: string, candidate: HardwareCandidate, retrievedAt: string): ExtractedHardware | null {
  const sections = html.split(/<[^>]+\bid="model_\d+"[^>]*>/i)
  const selected = sections.slice(1).find((section) => normalize(text(section.split('</')[0])) === normalize(candidate.model))
  if (!selected) return null
  const heating = selected.match(/\bmodeName"><p>Heating<\/p><\/div>[\s\S]*?EN 14511-2([\s\S]*?)(?=<div class="group">)/i)?.[1]
  if (!heating || !heating.includes('Low temperature') || !heating.includes('Medium temperature')) return null
  const labels = Object.fromEntries(heating.split('<div class="info-coll">').flatMap((column) => {
    const label = text(column.match(/class="info-label">([\s\S]*?)<\/div>/)?.[1] ?? '')
    const data = [...column.matchAll(/class="info-data">([\s\S]*?)<\/div>/g)].map((match) => singleNumber(match[1]))
    return label && data.length === 2 ? [[label, data]] : []
  }))
  const points: HardwarePerformancePoint[] = []
  const sourceId = 'keymark'
  for (const [index, waterC] of [35, 55].entries()) {
    const outputKW = labels['Heat output']?.[index]
    const inputKW = labels['El input']?.[index]
    const cop = labels.COP?.[index]
    if (outputKW && inputKW && cop && cop > 1 && cop <= 12) {
      points.push({ outdoorC: 7, waterC, outputKW, inputKW, cop, sourceId, method: 'published' })
    }
  }
  if (!points.length) return null
  const point55 = points.find((point) => point.waterC === 55)
  return {
    source: { id: sourceId, kind: 'certificate', title: 'Heat Pump KEYMARK test results · EN 14511', url: KEYMARK_PANASONIC_09, retrievedAt },
    specs: {
      ratedOutputKW: sourced(point55?.outputKW, sourceId, [.1, 200], 'A7/W55'),
      ratedInputKW: sourced(point55?.inputKW, sourceId, [.01, 200], 'A7/W55'),
      defrost: /<span>Defrost test<\/span>[\s\S]{0,130}?<p>passed<\/p>/i.test(selected)
        ? { value: 'EN 14511-4 defrost test passed', sourceId, confidence: 'high' } : undefined,
    },
    points,
  }
}

const families = ['whmdc05j3e5', 'whmdc07j3e5', 'whmdc09j3e5']

export function extractPanasonicPdf(pages: string[], candidate: HardwareCandidate, url: string, retrievedAt: string): ExtractedHardware | null {
  const selectedIndex = families.indexOf(normalize(candidate.model))
  if (selectedIndex < 0) return null
  const pointPages = pages.map((page, index) => ({ index, content: text(page).replace(/[−–‑]/g, '-') }))
    .filter(({ content }) => families.every((name) => normalize(content).includes(name)) && /Heating capacity\s*\/\s*COP/i.test(content))
  for (const { index, content } of pointPages) {
    // Secure association by requiring the three ordered identifiers before the table. Technical
    // PDF pages with an unrecognized layout are left unparsed instead of guessing column mapping.
    const header = normalize(content.split(/Heating capacity\s*\/\s*COP/i)[0].split(/Outdoor unit/i).at(-1) ?? '')
    if (!header.startsWith(families.join(''))) continue
    const specs: HardwareSpecifications = {}
    const points: HardwarePerformancePoint[] = []
    const sourceId = 'panasonic-pdf'
    const values = /Heating capacity\s*\/\s*COP\s*\(\s*A\s*([+-]?\s*\d+)\s*°?\s*C\s*[,/]?\s*W\s*(\d+)\s*°?\s*C\s*\)\s*(?:kW\s*\/\s*(?:COP|[-–])?\s*)?((?:\s*\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?){3})/gi
    for (const match of content.matchAll(values)) {
      const row = Array.from(match[3].matchAll(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/g))
      const outputKW = numberIn(row[selectedIndex]?.[1])
      const cop = numberIn(row[selectedIndex]?.[2])
      const outdoorC = Number(match[1].replace(/\s/g, ''))
      const waterC = Number(match[2])
      if (!outputKW || !cop || outputKW > 100 || cop < 1 || cop > 12) continue
      points.push({ outdoorC, waterC, outputKW, cop, sourceId, method: 'published' })
    }
    if (!points.length) continue
    const point55 = points.find((point) => point.outdoorC === 7 && point.waterC === 55)
    specs.ratedOutputKW = sourced(point55?.outputKW, sourceId, [.1, 200], 'A7/W55')
    const operating = content.match(/Operation range \(outdoor temperature\)\s*Heat\s*°\s*C((?:\s*[+-]?\d+\s*~\s*[+-]?\d+){3})/i)
    const operatingRanges = operating ? [...operating[1].matchAll(/([+-]?\d+)\s*~\s*([+-]?\d+)/g)] : []
    const outlet = content.match(/Water outlet\s*Heat\s*°\s*C((?:\s*[+-]?\d+\s*~\s*[+-]?\d+){3})/i)
    const outletRanges = outlet ? [...outlet[1].matchAll(/([+-]?\d+)\s*~\s*([+-]?\d+)/g)] : []
    specs.maxWaterC = sourced(numberIn(outletRanges[selectedIndex]?.[2]), sourceId, [40, 95], 'Maximum leaving water temperature in heating mode')
    specs.minOutdoorC = sourced(numberIn(operatingRanges[selectedIndex]?.[1]), sourceId, [-40, 0], 'Heating operating envelope')
    specs.maxOutdoorC = sourced(numberIn(operatingRanges[selectedIndex]?.[2]), sourceId, [15, 70], 'Heating operating envelope')
    const heater = content.match(/Capacity of integrated electric heater\s*kW\s*([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)/i)
    specs.builtInHeaterKW = sourced(numberIn(heater?.[selectedIndex + 1]), sourceId, [.01, 50], 'Integrated heater rated capacity')
    const energy = content.match(/Heating average climate[\s\S]{0,135}?SCOP((?:\s*\d+[.,]\d+\s*\/\s*\d+[.,]\d+){3})/i)
    const entries = energy ? [...energy[1].matchAll(/(\d+[.,]\d+)\s*\/\s*(\d+[.,]\d+)/g)] : []
    specs.scop = sourced(numberIn(entries[selectedIndex]?.[2]), sourceId, [1, 10], 'Space heating, W55, average climate')
    const rating = content.match(/Energy class heating average climate[^)]{0,55}\)\s*A\+{1,3}\s*to D((?:\s*A\+{1,3}\s*\/\s*A\+{1,3}){3})/i)
    const classes = rating ? [...rating[1].matchAll(/(A\+{1,3})\s*\/\s*(A\+{1,3})/g)] : []
    if (classes[selectedIndex]?.[2]) specs.efficiencyClass = { value: classes[selectedIndex][2], sourceId, condition: 'Space heating, W55, average climate', confidence: 'high' }
    return {
      source: { id: sourceId, kind: 'manufacturer', title: 'Panasonic Aquarea J Generation technical catalogue', url: `${url}#page=${index + 1}`, retrievedAt },
      specs, points,
    }
  }
  return null
}

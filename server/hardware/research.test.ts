import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../../src/core/config'
import { heatPumpThermal } from '../../src/core/physics'
import { applyHardwareProfile } from '../../src/hardware/performance'
import type { WeatherHour } from '../../src/core/types'
import type { HardwareSource } from '../../src/hardware/types'
import { extractHplib, manufacturerCandidates, parseHplib, searchCatalog } from './catalog'
import { extractPanasonicPdf } from './documents'
import { mergeHardware } from './plugin'

const now = '2026-12-06T09:00:00Z'
const candidate = manufacturerCandidates[2]
const source = (id: string, kind: HardwareSource['kind']): HardwareSource => ({
  id, kind, url: 'https://example.com/fixture', title: id, retrievedAt: now,
})
const citation = (value: number, sourceId: string) => ({ value, sourceId, condition: 'A7/W55', confidence: 'high' as const })
const weather = (temperatureC: number): WeatherHour => ({
  at: Date.parse(now), temperatureC, cloudCoverPct: 0, directWm2: 0, diffuseWm2: 0, shortwaveWm2: 0, tiltedWm2: 0, windKmh: 0, humidityPct: 40,
})

describe('hardware evidence and performance', () => {
  it('finds exact candidates and avoids showing an invented code as a match', () => {
    expect(searchCatalog('Panasonic WH-MDC09J3E5', manufacturerCandidates)[0]).toEqual(candidate)
    expect(searchCatalog('Panasonic WH-MDC99J3E5', manufacturerCandidates)).toEqual([])
  })

  it('reads the supported PDF column for the exact selected model', () => {
    const text = 'Outdoor unit WH-MDC05J3E5 WH-MDC07J3E5 WH-MDC09J3E5 Heating capacity / COP (A7°C, W55°C) kW / COP 5.2 / 2.71 6.8 / 2.81 8.95 / 2.78'
    const result = extractPanasonicPdf([text], candidate, '/fixture.pdf', now)
    expect(result?.points[0]).toMatchObject({ outdoorC: 7, waterC: 55, outputKW: 8.95, cop: 2.78, method: 'published' })
    expect(extractPanasonicPdf([text.replace('WH-MDC09J3E5', 'WRONG')], candidate, '/fixture.pdf', now)).toBeNull()
    expect(result?.specs.ratedInputKW).toBeUndefined()
  })

  it('uses HPLib rated watts as kilowatts and leaves unpublished minimums missing', () => {
    const entries = parseHplib([
      'Manufacturer,Titel,Type,Model,P_el_h_ref [W],P_th_h_ref [W],COP_ref',
      'Maker,Exact-42,Outdoor Air/Water,Series,2000,6000,3',
    ].join('\n'))
    const result = extractHplib(entries[0], now)
    expect(result.points[0]).toMatchObject({ inputKW: 2, outputKW: 6, cop: 3 })
    expect(result.specs.minOutputKW).toBeUndefined()
  })

  it('records a same-condition conflict and prefers manufacturer evidence', () => {
    const profile = mergeHardware(candidate, [
      { source: source('certificate', 'certificate'), specs: { ratedOutputKW: citation(8, 'certificate') }, points: [] },
      { source: source('manufacturer', 'manufacturer'), specs: { ratedOutputKW: citation(9, 'manufacturer') }, points: [] },
    ], now)
    expect(profile.specs.ratedOutputKW?.value).toBe(9)
    expect(profile.conflicts).toEqual([{ field: 'ratedOutputKW', acceptedSourceId: 'manufacturer', alternativeSourceId: 'certificate', acceptedValue: 9, alternativeValue: 8 }])
    expect(profile.missing).toContain('ratedInputKW')
    expect(applyHardwareProfile(defaultConfig.heatPump, profile).enabled).toBe(false)
  })

  it('uses condition-specific input and output and honors known inverter and minimum limits', () => {
    const profile = mergeHardware(candidate, [{
      source: source('manufacturer', 'manufacturer'),
      specs: { minOutputKW: citation(2, 'manufacturer'), minOutdoorC: citation(-20, 'manufacturer'),
        modulation: { value: 'inverter', confidence: 'high', sourceId: 'manufacturer' }, scop: citation(9, 'manufacturer') },
      points: [
        { outdoorC: 0, waterC: 55, outputKW: 5, inputKW: 2.5, sourceId: 'manufacturer', method: 'published' },
        { outdoorC: 10, waterC: 55, outputKW: 7, inputKW: 2, sourceId: 'manufacturer', method: 'published' },
      ],
    }], now)
    const config = applyHardwareProfile(defaultConfig.heatPump, profile)
    const normal = heatPumpThermal(config, 48, weather(10))
    const reduced = heatPumpThermal(config, 48, weather(10), false, .1)
    expect(normal).toMatchObject({ powerKW: 7, electricalInputKW: 2, cop: 3.5 })
    expect(reduced.powerKW).toBe(2)
    expect(reduced.electricalInputKW).toBeCloseTo(2 / 3.5)
    expect(heatPumpThermal(config, 48, weather(0)).cop).toBeLessThan(normal.cop)
    expect(heatPumpThermal(config, 48, weather(-21)).powerKW).toBe(0)
  })
})

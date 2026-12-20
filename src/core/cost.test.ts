import { describe, expect, it } from 'vitest'
import { normalizeMarketPrices } from '../../server/market'
import { STEP_MS } from './config'
import { efficiencyGroups, electricityCostEUR, parseTariffFile, projectAnnualHeatingCost, rateOverrideAt, summarizeHeatingCycles } from './cost'
import { intervalTariffAt, tariffAt } from './time'
import type { TariffConfig } from './types'

const at = Date.UTC(2026, 11, 1)

describe('electricity cost', () => {
  it('combines hourly imports, a fixed or time-of-use fallback, and a per-unit charge across rate changes', () => {
    const dynamic = parseTariffFile('startAt,endAt,rateEURPerKWh\n2026-12-01T00:05Z,2026-12-01T01:00Z,-0.05')
    const tariff: TariffConfig = {
      baseEURPerKWh: .20, variableEURPerKWh: .03, intervalSource: 'imported-retail', intervals: dynamic,
      bands: [{ id: 'early', days: [2], start: '00:00', end: '00:05', rateEURPerKWh: .1 }],
    }
    expect(rateOverrideAt(tariff, at)).toBeUndefined()
    expect(tariffAt(tariff, at + 5 * 60_000, 'UTC')).toBeCloseTo(-.02)
    expect(tariffAt(tariff, at + 3_600_000, 'UTC')).toBeCloseTo(.23)
    expect(intervalTariffAt(tariff, at, 'UTC')).toBeCloseTo((5 * .13 + 10 * -.02) / 15)
    expect(electricityCostEUR(3.2, -.02)).toBeCloseTo(-.064)
  })

  it('does not silently fill missing or overlapping uploaded rates', () => {
    const a = { startAt: at, endAt: at + 3_600_000, rateEURPerKWh: .23 }
    expect(() => parseTariffFile(JSON.stringify([a, a]))).toThrow(/overlap/)
    expect(() => parseTariffFile(JSON.stringify([{ ...a, rateEURPerKWh: null }]))).toThrow()
    const second = { ...a, startAt: at + 7_200_000, endAt: at + 10_800_000 }
    const intervals = parseTariffFile(JSON.stringify([second, a]))
    expect(rateOverrideAt({ baseEURPerKWh: .2, bands: [], intervals }, at + 5_000_000)).toBeUndefined()
  })

  it('normalizes published quarter-hour wholesale prices from EUR/MWh and preserves missing periods', () => {
    const time = at / 1000
    const fixture = {
      price: [140, null, -40, 100], unix_seconds: [time, time + 900, time + 1800, time + 2700],
      unit: 'EUR / MWh', license_info: 'The data provided herein is for private and internal use only.',
    }
    const curve = normalizeMarketPrices(fixture, at, at + 3_600_000)
    expect(curve.map((row) => row.rateEURPerKWh)).toEqual([.14, -.04, .1])
    expect(curve[1].startAt - curve[0].endAt).toBe(900_000)
    expect(() => normalizeMarketPrices({ ...fixture, unit: 'USD / MWh' }, at, at + 3_600_000)).toThrow()
    expect(() => normalizeMarketPrices({ ...fixture, license_info: 'Updated usage terms' }, at, at + 3_600_000)).toThrow()
  })

  it('tallies heating cycles without filling missing cost data and reports weighted COP by condition', () => {
    const sample = { at: at + STEP_MS, electricityKWh: 1, costEUR: .3, heatPumpHours: .25 }
    const continuous = { ...sample, at: at + 2 * STEP_MS }
    const gap = { ...sample, at: at + 4 * STEP_MS, costEUR: undefined }
    const cycles = summarizeHeatingCycles([sample, continuous, gap])
    expect(cycles).toHaveLength(2)
    expect(cycles[0]).toMatchObject({ electricityKWh: 2, costEUR: .6, heatPumpHours: .5 })
    expect(cycles[1].costEUR).toBeNull()
    const coldSample = { ...sample, outdoorC: 2, waterC: 50, targetC: 55, localHour: 4, heatPumpThermalKWh: 3, heatPumpElectricityKWh: 1 }
    const groups = efficiencyGroups([coldSample, { ...coldSample, at: continuous.at, heatPumpThermalKWh: 1, heatPumpElectricityKWh: .5 }])
    expect(groups.find((group) => group.dimension === 'outdoor')?.cop).toBeCloseTo(4 / 1.5)
    expect(groups.find((group) => group.dimension === 'target')?.from).toBe(55)
    expect(groups.find((group) => group.dimension === 'hour')?.from).toBe(4)
  })

  it('withholds annualized estimates when too few complete days are available', () => {
    expect(projectAnnualHeatingCost([2, 4])).toBeNull()
    expect(projectAnnualHeatingCost([2, 2, 2, 2, 2, 2, 2])).toEqual({ estimatedEUR: 730, lowEUR: 730, highEUR: 730, samples: 7 })
  })
})

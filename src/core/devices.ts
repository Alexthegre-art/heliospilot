import { heatPumpThermal, solarThermal } from './physics'
import type { HeatPumpConfig, ResistanceConfig, SimulationState, SolarConfig, TankState, TariffConfig, WeatherHour } from './types'
import { tariffAt } from './time'

export type ChannelQuality = 'simulated' | 'measured' | 'stale' | 'unavailable'
export type FailSafeReason = 'sensorUnavailable' | 'staleSensor' | 'communicationLost' | 'equipmentLimit' | 'manualStop'
export interface DeviceReading<Value> {
  at: number
  quality: ChannelQuality
  value: Value | null
}

export interface DeviceCapabilities {
  readTelemetry: boolean
  requestOperation: boolean
  authoritativeSafetyInterlock: 'independent' | 'virtual'
}

export interface OperatingRequest {
  requestId: string
  enable: boolean
  expiresAt: number
}

export type OperatingConfirmation =
  | { requestId: string; acknowledgedAt: number; enabled: boolean }
  | { requestId: string; acknowledgedAt: number; failure: FailSafeReason }

export type ManualOverride = { mode: 'automatic' } | { mode: 'stop'; until: number | null }

/** Equipment-specific commissioning must supply these policies before a physical adapter is used. */
export interface CommissionedSafetyPolicy {
  maximumStoredC: number
  maximumDeliveryC: number
  sensorStaleAfterMs: number
  independentHighLimit: true
  independentAntiScalding: true
  hygieneProgram?: { targetC: number; holdingMinutes: number; dueAt: number }
}

export interface TemperatureSensorAdapter {
  read(at: number): Promise<DeviceReading<TankState>>
}

export interface ControllableDeviceAdapter<Reading> {
  capabilities(): DeviceCapabilities
  read(at: number): Promise<DeviceReading<Reading>>
  requestOperation?(request: OperatingRequest): Promise<OperatingConfirmation>
}

export type HeatPumpAdapter = ControllableDeviceAdapter<{ inputKW: number; outputKW: number; cop: number }>
export type ElectricHeaterAdapter = ControllableDeviceAdapter<{ inputKW: number }>

export interface SolarThermalAdapter {
  read(at: number): Promise<DeviceReading<{ powerKW: number; efficiency: number }>>
}

export interface EnergyMeterAdapter {
  read(at: number): Promise<DeviceReading<{ consumptionKWh: number }>>
}

export interface TariffProvider {
  rateEURPerKWh(at: number, timeZone: string): number
}

export interface SimulationClock {
  now(): number
}

export interface CalibrationSample {
  at: number
  simulated: boolean
  estimatedSolarKWh: number
  predictedTank: TankState
  observedTank: TankState
  predictedDemandL: number
  observedDemandL: number
  heatPumpMinutes: number
  observedElectricityKWh: number
}

export function readCalibrationError(sample: CalibrationSample) {
  return {
    upperErrorC: sample.observedTank.upperC - sample.predictedTank.upperC,
    lowerErrorC: sample.observedTank.lowerC - sample.predictedTank.lowerC,
    demandErrorL: sample.observedDemandL - sample.predictedDemandL,
    source: sample.simulated ? 'simulated' : 'measured',
  }
}

function simulatedReading<T>(at: number, value: T): DeviceReading<T> {
  return { at, quality: 'simulated', value }
}

const virtualCapabilities: DeviceCapabilities = { readTelemetry: true, requestOperation: false, authoritativeSafetyInterlock: 'virtual' }

export class MockTemperatureSensor implements TemperatureSensorAdapter {
  constructor(private readonly currentTank: () => TankState) {}
  async read(at: number) { return simulatedReading(at, { ...this.currentTank() }) }
}

/** Virtual devices accept pure model estimates. Every simulated request is applied by advance(). */
export class VirtualHeatPump implements HeatPumpAdapter {
  constructor(private readonly telemetry = () => ({ inputKW: 0, outputKW: 0, cop: 0 })) {}
  capabilities() { return virtualCapabilities }
  async read(at: number) { return simulatedReading(at, this.telemetry()) }
  static tankTemperature({ at, tank }: Pick<SimulationState, 'at' | 'tank'>) {
    // The virtual pump reads the layer its heat exchanger operates on.
    return { at, quality: 'simulated', value: tank.lowerC } as const satisfies DeviceReading<number>
  }
  static estimate(config: HeatPumpConfig, lowerC: number, weather: WeatherHour, starting: boolean) {
    return heatPumpThermal(config, lowerC, weather, starting)
  }
}

export class VirtualElectricHeater implements ElectricHeaterAdapter {
  constructor(private readonly inputKW = () => 0) {}
  capabilities() { return virtualCapabilities }
  async read(at: number) { return simulatedReading(at, { inputKW: this.inputKW() }) }
  static estimate(config: ResistanceConfig) { return config.enabled ? Math.max(0, config.powerKW) : 0 }
}

export class VirtualSolarCollector implements SolarThermalAdapter {
  constructor(private readonly telemetry = () => ({ powerKW: 0, efficiency: 0 })) {}
  async read(at: number) { return simulatedReading(at, this.telemetry()) }
  static estimate(config: SolarConfig, tank: TankState, weather: WeatherHour) {
    return solarThermal(config, tank, weather)
  }
}

export class VirtualEnergyMeter implements EnergyMeterAdapter {
  constructor(private readonly electricityKWh: () => number) {}
  async read(at: number) { return simulatedReading(at, { consumptionKWh: this.electricityKWh() }) }
}

export class ConfiguredTariff implements TariffProvider {
  constructor(private readonly tariff: TariffConfig) {}
  rateEURPerKWh(at: number, timeZone: string) { return tariffAt(this.tariff, at, timeZone) }
}

import type { HardwareProfile } from '../hardware/types'

export interface LocationConfig {
  name: string
  latitude: number
  longitude: number
  timeZone: string
}

export interface TankConfig {
  capacityL: number
  upperFraction: number
  insulationWK: number
  mixingWK: number
  inletC: number
  maxC: number
  roomC: number
}

export interface SolarConfig {
  enabled: boolean
  areaM2: number
  tiltDeg: number
  azimuthDeg: number
  type: 'flatPlate' | 'evacuatedTube'
  eta0: number
  a1: number
  a2: number
  shading: number
  /** Bounded correction for the tank's observed response at different radiation levels. */
  observedResponse?: { irradiance: number; factor: number }[]
  calibration?: {
    factor: number
    irradianceSlope: number
    temperatureSlope: number
    range: SolarObservationRange
    maximumFactor: number
  }
}

export interface SolarObservationRange {
  minIrradiance: number
  maxIrradiance: number
  minDeltaC: number
  maxDeltaC: number
}

export interface CopPoint {
  liftC: number
  cop: number
}

export interface HeatPumpObservationRange {
  minOutdoorC: number
  maxOutdoorC: number
  minWaterC: number
  maxWaterC: number
}

export interface HeatPumpConfig {
  enabled: boolean
  nominalInputKW: number
  nominalOutputKW: number
  maxOutputKW: number
  minOutdoorC: number
  maxOutdoorC: number
  maxWaterC: number
  minOnMinutes: number
  minOffMinutes: number
  startupFactor: number
  defrostFactor: number
  copCurve: CopPoint[]
  profile?: HardwareProfile
  modelReference?: string
  calibration?: {
    outputMultiplier: number
    copMultiplier: number
    outdoorSlope?: number
    waterSlope?: number
    outputRange?: HeatPumpObservationRange
    copRange?: HeatPumpObservationRange
    uncertaintyMultiplier?: number
  }
}

export interface ResistanceConfig {
  enabled: boolean
  powerKW: number
  thermalRetention?: number
}

/** Local wall-clock demand windows. Sunday is day 0. End at 24:00 or wrap to the next day. */
export interface DemandWindow {
  id: string
  days: number[]
  start: string
  end: string
  targetC?: number
}

export interface HouseholdConfig {
  people: number
  showersPerPerson: number
  showerMinutes: number
  flowLPerMinute: number
  showerC: number
  windows: DemandWindow[]
  guests: number
  guestsUntil: number | null
  mode: 'home' | 'away' | 'holiday'
  awayUntil: number | null
}

export interface TariffBand {
  id: string
  days: number[]
  start: string
  end: string
  rateEURPerKWh: number
}

export interface TariffConfig {
  baseEURPerKWh: number
  baseSource?: 'user-entered' | 'illustrative'
  bands: TariffBand[]
  variableEURPerKWh?: number
  intervals?: TariffInterval[]
  intervalSource?: 'imported-retail' | 'wholesale-indexed'
  intervalProvenance?: { url: string; licenseURL: string; retrievedAt: number; market: string }
}

export interface TariffInterval {
  startAt: number
  endAt: number
  rateEURPerKWh: number
}

export type Preference = 'efficiency' | 'cost' | 'balanced' | 'availability'

export interface Config {
  location: LocationConfig
  tank: TankConfig
  solar: SolarConfig
  heatPump: HeatPumpConfig
  resistance: ResistanceConfig
  household: HouseholdConfig
  tariff: TariffConfig
  preference: Preference
  weatherWeights: Record<string, number>
  conventional?: { mode: 'thermostat' | 'timer'; leadMinutes: number; hysteresisC: number }
}

export interface WeatherHour {
  at: number
  temperatureC: number
  cloudCoverPct: number
  directWm2: number
  diffuseWm2: number
  shortwaveWm2: number
  tiltedWm2: number
  windKmh: number
  humidityPct: number
}

export interface WeatherForecast {
  hours: WeatherHour[]
  conservative: WeatherHour[]
  optimistic: WeatherHour[]
  source: 'live' | 'cached' | 'demo'
  updatedAt: number | null
  sunrise: number | null
  sunset: number | null
  timeZone: string
  days: { date: string; sunrise: number | null; sunset: number | null }[]
  confidence: 'low' | 'medium' | 'high'
  models: string[]
  disagreement?: { temperatureC: number; tiltedWm2: number }
  estimatedFields?: Exclude<keyof WeatherHour, 'at'>[]
}

export interface WeatherRequest {
  latitude: number
  longitude: number
  timeZone: string
  tiltDeg: number
  azimuthDeg: number
  weights?: Record<string, number>
}

export interface WeatherProvider {
  getForecast(request: WeatherRequest, options?: { force?: boolean; signal?: AbortSignal }): Promise<WeatherForecast>
}

export interface TankState {
  upperC: number
  lowerC: number
}

export interface Action {
  heatPump: boolean
  resistance: boolean
  heatLimitC?: number
  heatPumpFraction?: number
}

export interface TemperatureService {
  checkpoints: number
  compliantCheckpoints: number
  belowDegreeHours: number
  aboveDegreeHours: number
}

export interface DayMetrics {
  electricityKWh: number
  heatPumpElectricityKWh: number
  resistanceElectricityKWh: number
  solarKWh: number
  heatPumpKWh: number
  resistanceKWh: number
  lossKWh: number
  thermalDeliveredKWh: number
  costEUR: number
  requestedL: number
  deliveredL: number
  unmetL: number
  heatPumpHours: number
  resistanceHours: number
  solarHours: number
  temperatureService?: TemperatureService
}

export interface StepMetrics extends DayMetrics {
  weather: WeatherHour
  solarKW: number
  heatPumpInputKW: number
  heatPumpOutputKW: number
  heatPumpCOP: number
  resistanceKW: number
  collectorEfficiency: number
  ambientGainKWh: number
  demandL: number
  availableL: number
  action: Action
}

export interface SimulationState {
  at: number
  tank: TankState
  heatPumpOn: boolean
  heatPumpRunSteps: number
  heatPumpOffSteps: number
  last: StepMetrics | null
  ledger: Record<string, DayMetrics>
}

export type PlanReason = 'ready' | 'solar' | 'warmer' | 'cheap' | 'reduceLoss' | 'heatPump' | 'boost' | 'shortfall' | 'urgent' | 'conservative' | 'away'
export type StrategyId = 'electric' | 'fixed' | 'extended' | 'reactive' | 'solarReactive' | 'predictive'
export type AlternativeId = StrategyId | 'passive' | 'immediate' | 'pumpOnly'

export interface PlanAlternative {
  id: AlternativeId
  electricityKWh: number
  costEUR: number
  shortfallL: number
  readyAt: number | null
  reason: 'shortfall' | 'moreElectricity' | 'moreCost' | 'later' | 'tradeoff'
}

export interface PlanStep {
  /** Start of the 15 minute interval. Tank, power averages and available water are interval results. */
  at: number
  action: Action
  weather: WeatherHour
  tank: TankState
  metrics: StepMetrics
  demandL: number
  rateEURPerKWh: number
  availableL: number
  temperatureTarget?: { targetC: number; minC: number; maxC: number; atStart: boolean }
}

export interface PlanWeatherProjection {
  scenario: 'expected' | 'adverse' | 'favorable'
  electricityKWh: number
  costEUR: number
  shortfallL: number
  readyAt: number | null
  predictedAtStartC: number | null
  temperatureService: TemperatureService
}

export interface Plan {
  steps: PlanStep[]
  readyAt: number | null
  firstActionAt: number | null
  targetL: number
  feasible: boolean
  shortfallL: number
  reason: PlanReason
  alternatives: PlanAlternative[]
  electricityKWh: number
  costEUR: number
  solarKWh: number
  riskShortfallL: number
  riskReadyAt: number | null
  projections: PlanWeatherProjection[]
  temperature?: {
    targetC: number
    startAt: number
    endAt: number
    predictedAtStartC: number | null
    compliant: boolean
    service: TemperatureService
    conservativeService: TemperatureService
    heatingStartAt?: number | null
    heatingHours: number
    electricityKWh: number
    costEUR: number
  }
}

export interface PlanOptions {
  horizonHours?: number
  urgentL?: number
  extraDemandL?: number
  alternatives?: boolean
  heatPumpAllowedAt?: (at: number) => boolean
  resistanceAllowedAt?: (at: number) => boolean
  firstStepAt?: number
  firstTemperatureWindowOnly?: boolean
  effectivePumpOutputFactor?: number
  liveHeatSetpointC?: number
  maintenanceBandC?: number
  compareWarmWindows?: boolean
  /** Previous plan shifted to this interval. Actions are scored again under the new state and forecast. */
  incumbent?: readonly Action[]
}

export interface AdvanceOptions {
  /** Extra mixed water drawn during the next interval. */
  extraDemandL?: number
}

export interface ComparisonResult extends DayMetrics {
  id: StrategyId
  equipment: 'resistance' | 'heatPump' | 'hybrid' | 'solarHybrid'
  servicePct: number
  effectiveCOP: number | null
}

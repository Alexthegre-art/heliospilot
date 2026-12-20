export type HardwareConfidence = 'high' | 'medium' | 'low'
export type HardwareSourceKind = 'manufacturer' | 'certificate' | 'registry' | 'research'

export interface HardwareSource {
  id: string
  title: string
  url: string
  kind: HardwareSourceKind
  retrievedAt: string
  publishedAt?: string
}

export interface HardwareSpec<T = number> {
  value: T
  sourceId: string
  condition?: string
  confidence: HardwareConfidence
}

export interface HardwareSpecifications {
  ratedOutputKW?: HardwareSpec
  ratedInputKW?: HardwareSpec
  minInputKW?: HardwareSpec
  maxInputKW?: HardwareSpec
  minOutputKW?: HardwareSpec
  maxOutputKW?: HardwareSpec
  minOutdoorC?: HardwareSpec
  maxOutdoorC?: HardwareSpec
  maxWaterC?: HardwareSpec
  minOnMinutes?: HardwareSpec
  minOffMinutes?: HardwareSpec
  standbyInputKW?: HardwareSpec
  separateAuxInputKW?: HardwareSpec
  builtInHeaterKW?: HardwareSpec
  scop?: HardwareSpec
  efficiencyClass?: HardwareSpec<string>
  modulation?: HardwareSpec<'inverter' | 'on-off'>
  defrost?: HardwareSpec<string>
  domesticHotWater?: HardwareSpec<string>
  operatingRestrictions?: HardwareSpec<string>
}

export interface HardwareCandidate {
  id: string
  manufacturer: string
  model: string
  range?: string
  sourceUrl: string
}

export interface HardwarePerformancePoint {
  outdoorC: number
  waterC: number
  outputKW?: number
  inputKW?: number
  cop?: number
  sourceId: string
  method: 'published' | 'regression'
}

export interface HardwareConflict {
  field: string
  acceptedSourceId: string
  alternativeSourceId: string
  acceptedValue: string | number
  alternativeValue: string | number
}

export interface HardwareProfile extends HardwareCandidate {
  specs: HardwareSpecifications
  points: HardwarePerformancePoint[]
  sources: HardwareSource[]
  retrievedAt: string
  confidence: HardwareConfidence
  missing: string[]
  assumptions: string[]
  conflicts?: HardwareConflict[]
}

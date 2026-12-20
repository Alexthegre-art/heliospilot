import type { HotWaterPause } from './hotWaterPause'

type ConnectionStatus = 'unconfigured' | 'invalid-configuration' | 'unavailable' | 'live'

export interface HeatPumpReading {
  status: ConnectionStatus
  tankC: number | null
  targetC: number | null
  dhwEnabled: boolean | null
  ecoEnabled?: boolean | null
}

export interface ControllerReading {
  status: ConnectionStatus
  enabled: boolean | null
  heatPump?: HeatPumpReading
  hotWaterPause?: HotWaterPause | null
}


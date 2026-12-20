export interface BoxEnergyStats {
  dayAt: number
  initialTankC: number
  initialReadingAt: number
  withHelioPilot: { kWh: number; covered: number; checkpoints: number }
  withoutHelioPilot: { kWh: number; covered: number; checkpoints: number }
  savingKWh: number | null
  baseline: 'timer' | 'thermostat'
  recorded?: { at: number; dhwMinutes: number | null; relayKWh: number | null }
}

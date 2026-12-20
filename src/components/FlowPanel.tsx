import { Activity, Clock3, FastForward, FlaskConical, Pause, Play } from 'lucide-react'
import type { Config, SimulationState } from '../core/types'
import type { Language } from '../app/types'
import type { ControllerReading } from '../hardware/controllerStatus'
import { copy, time } from '../localization/app'
import { EnergyFlow } from './EnergyFlow'
import type { FlowDetail } from './EnergyFlow'

interface FlowPanelProps {
  config: Config
  state: SimulationState
  language: Language
  onSelect?: (name: FlowDetail) => void
  controls?: { playing: boolean; busy: boolean; toggle: () => void; step: () => void }
  liveReading?: ControllerReading | null
  solarEstimateKW?: number
}

export function FlowPanel({ config, state, language, onSelect, controls, liveReading, solarEstimateKW }: FlowPanelProps) {
  const t = copy[language]
  const live = liveReading !== undefined
  const label = language === 'el' ? 'Μετρήσεις συσκευών' : 'Equipment readings'
  return (
    <section className="flow-panel" aria-label={live ? label : t.flow}>
      <header className="flow-panel-head">
        <div className="flow-panel-title"><Activity size={19} aria-hidden="true" /><h2>{live ? label : t.flow}</h2></div>
        {live ? <span className="simulation-label"><Activity size={13} aria-hidden="true" /><span>iLetComfort</span></span>
          : <span className="simulation-label" title={t.simulator}><FlaskConical size={13} aria-hidden="true" /><span>{t.simulationBadge}</span></span>}
      </header>
      <EnergyFlow config={config} state={state} language={language} onSelect={onSelect} liveReading={liveReading} solarEstimateKW={solarEstimateKW} />
      {!live && <footer className="flow-panel-foot">
        <span className="flow-time-label"><Clock3 size={15} aria-hidden="true" />{t.simulationTime}</span>
        <div className="flow-clock">
          <span title={t.simulationTime} className="tabular">{time(language, state.at, config.location.timeZone)}</span>
          {controls && <div className="flow-transport" role="group" aria-label={t.simulatorControls}>
            <button type="button" className="flow-control flow-control--play" aria-label={controls.playing ? t.pause : t.play} title={controls.playing ? t.pause : t.play}
              onClick={controls.toggle} disabled={controls.busy}>
              {controls.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
            </button>
            <button type="button" className="flow-control" aria-label={t.advance} title={t.advance}
              onClick={controls.step} disabled={controls.busy}><FastForward size={17} /></button>
          </div>}
        </div>
      </footer>}
    </section>
  )
}

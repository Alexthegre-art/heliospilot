import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Config, SimulationState } from '../core/types'
import { clamp, usableWaterL, VirtualHeatPump } from '../core'
import type { Language } from '../app/types'
import type { ControllerReading } from '../hardware/controllerStatus'
import { copy, number } from '../localization/app'

export type FlowDetail = 'solar' | 'pump' | 'resistance' | 'tank' | 'shower' | 'cold'

interface FlowSource {
  name: Exclude<FlowDetail, 'tank'>
  label: string
  shortLabel?: string
  x: number
  y: number
  port: [x: number, y: number]
  strength: number
  value: string
  caption?: string
}

const palette = {
  solar: '#ffd18a', pump: '#83edd8', resistance: '#c7abff', tank: '#ffac92', shower: '#ffab92', cold: '#91caff',
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const change = () => setMatches(media.matches)
    change()
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [query])
  return matches
}

function Symbol({ name, active }: { name: Exclude<FlowDetail, 'tank'>; active: boolean }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  if (name === 'solar') return (
    <g {...common}>
      <path d="M-12 8h24l-3-9H-9zM-10 3.5h20m-13-4L-4 8m7-8.5L4 8m-4 0v4m-5 0H5" />
      <path className={active ? 'sun-ray' : undefined} d="M-4-7a4 4 0 0 1 8 0M0-15v2m-7 0 1.7 1.7m12.3-1.7-1.7 1.7m-13 4.3h1.7m11.9 0H8" />
    </g>
  )
  if (name === 'pump') return (
    <g {...common}>
      <rect x="-14" y="-10.5" width="28" height="21" rx="5" /><circle cx="-2" r="7" />
      <path d="M9-4v8M-10 11v2m20-2v2" />
      <g transform="translate(-2)">
        <g className={active ? 'pump-fan' : undefined} fill="currentColor" stroke="none">
          <path d="M0-1c-4-1-3.5-5 .3-4.9C3-5.8 3-3 0-1Zm.8 1.1c2.9-2.9 6.1-.6 4.3 2.5C3.9 4.8 1.4 3.4.8.1Zm-1.5.5c1 4-2.4 5.7-4.1 2.7C-6 1-3.6-.6-.7.6Z" />
        </g>
      </g>
    </g>
  )
  if (name === 'resistance') return <path {...common} d="M-12 9h3a2 2 0 0 0 2-2v-13a3 3 0 0 1 6 0v12a3 3 0 0 0 6 0V-5a3 3 0 0 1 6 0v14" />
  if (name === 'cold') return <path {...common} d="M0-12C1.4-8 8.5-2.4 8.5 3A8.5 8.5 0 1 1-8.5 3C-8.5-2.4-1.4-8 0-12Zm-4.2 15a4.2 4.2 0 0 0 3 4" />
  return <path {...common} d="M-10-2v-5a5 5 0 0 1 10 0v1m-6 5a8 8 0 0 1 12 0l1 2H-7zm-1 6v1m4-1v1m4-1v1m4-1v1m-8 3v1m4-1v1" />
}

function Node({ name, x, y, label, shortLabel, value, caption, active, compact, surface, onPress }: {
  name: Exclude<FlowDetail, 'tank'>
  x: number
  y: number
  label: string
  shortLabel?: string
  value: string
  caption?: string
  active: boolean
  compact: boolean
  surface: string
  onPress?: () => void
}) {
  return (
    <g transform={`translate(${x} ${y})`} className={`flow-node ${active ? 'is-on' : ''}`} style={{ color: palette[name] }}
      data-testid={`flow-${name}`} data-active={active}
      role={onPress ? 'button' : undefined} tabIndex={onPress ? 0 : undefined}
      aria-label={caption ? `${label}, ${value}, ${caption}` : `${label}, ${value}`} onClick={onPress}
      onKeyDown={onPress ? (event) => activate(event, onPress) : undefined}>
      <rect x={compact ? -53 : -79} width={compact ? 106 : 158} y="-30" height={caption && !compact ? 106 : 93} fill="transparent" />
      {active && <rect x="-31" y="-31" width="62" height="62" rx="22" className="node-halo" />}
      <rect className="node-disc" x="-25" y="-25" width="50" height="50" rx="17" fill={`url(#${surface})`} />
      <rect className="node-tint" x="-24.5" y="-24.5" width="49" height="49" rx="16.5" />
      <g className="node-symbol"><Symbol name={name} active={active} /></g>
      <text className="flow-node-label" textAnchor="middle" y="46">{compact && shortLabel ? shortLabel : label}</text>
      <text className="flow-node-value" textAnchor="middle" y="63">{value}</text>
      {caption && !compact && <text className="flow-node-caption" textAnchor="middle" y="79">{caption}</text>}
    </g>
  )
}

function activate(event: KeyboardEvent, callback: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    callback()
  }
}

function Line({ path, name, strength, animated }: { path: string; name: FlowDetail; strength: number; animated: boolean }) {
  const active = strength > 0
  const seconds = 4.2 - Math.min(1, strength) * 2.1
  return (
    <g className={`flow-pipe ${active ? 'is-on' : ''}`} data-testid={`flow-pipe-${name}`} style={{ color: palette[name] }} aria-hidden="true">
      <path d={path} className="pipe-channel" />
      <path d={path} className="pipe-core" />
      {active && animated && [0, 1].map((particle) => (
        <g key={particle}>
          <ellipse rx="7.5" ry="4.3" fill="currentColor" fillOpacity=".25" />
          <path d="M-6 0h8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="2" r="1.9" fill="#fff" />
          <animateMotion path={path} dur={`${seconds}s`} begin={`${-seconds * particle / 2}s`} rotate="auto" repeatCount="indefinite" />
        </g>
      ))}
    </g>
  )
}

function FlowSurfaces({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-node`} x2=".8" y2="1">
        <stop stopColor="#283956" /><stop offset=".46" stopColor="#1c2a43" /><stop offset="1" stopColor="#141e33" />
      </linearGradient>
      <linearGradient id={`${id}-shell`} x2="1" y2=".16">
        <stop stopColor="#515e73" /><stop offset=".10" stopColor="#95abc5" />
        <stop offset=".24" stopColor="#35465f" /><stop offset=".53" stopColor="#1e2c43" />
        <stop offset=".83" stopColor="#27374f" /><stop offset="1" stopColor="#6d829a" />
      </linearGradient>
      <linearGradient id={`${id}-rim`} x2=".85" y2="1">
        <stop stopColor="#e9f4ff" stopOpacity=".87" /><stop offset=".23" stopColor="#9bcaef" stopOpacity=".39" />
        <stop offset=".58" stopColor="#738bb6" stopOpacity=".27" /><stop offset="1" stopColor="#adcefa" stopOpacity=".76" />
      </linearGradient>
      <linearGradient id={`${id}-cool`} x2=".86" y2="1">
        <stop stopColor="#345a8c" /><stop offset=".42" stopColor="#224870" />
        <stop offset=".82" stopColor="#29679b" /><stop offset="1" stopColor="#193450" />
      </linearGradient>
      <linearGradient id={`${id}-warm`} x2=".75" y2="1">
        <stop stopColor="#ffba98" /><stop offset=".29" stopColor="#dc826f" />
        <stop offset=".73" stopColor="#8e4d60" /><stop offset="1" stopColor="#6b405d" />
      </linearGradient>
      <linearGradient id={`${id}-refraction`} x2="1">
        <stop stopColor="#081124" stopOpacity=".58" /><stop offset=".09" stopColor="#e1edff" stopOpacity=".19" />
        <stop offset=".17" stopColor="#eef6ff" stopOpacity=".28" /><stop offset=".24" stopColor="#d7efff" stopOpacity=".06" />
        <stop offset=".53" stopColor="#e8f4ff" stopOpacity="0" /><stop offset=".89" stopColor="#182540" stopOpacity=".26" />
        <stop offset=".98" stopColor="#d6e8ff" stopOpacity=".42" /><stop offset="1" stopColor="#0e1b31" stopOpacity=".44" />
      </linearGradient>
      <linearGradient id={`${id}-readout`} x2="0" y2="1">
        <stop stopColor="#1b2132" /><stop offset="1" stopColor="#121725" />
      </linearGradient>
      <radialGradient id={`${id}-halo`}>
        <stop stopColor="#6d9cff" stopOpacity=".22" /><stop offset=".61" stopColor="#436be0" stopOpacity=".12" />
        <stop offset="1" stopColor="#405dba" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-base`}>
        <stop stopColor="#020513" stopOpacity=".87" /><stop offset="1" stopColor="#020513" stopOpacity="0" />
      </radialGradient>
    </defs>
  )
}

function TankVessel({ id, x, top, width, height, upperFraction, warm, lowerWarm, moving, temperature }: {
  id: string
  x: number
  top: number
  width: number
  height: number
  upperFraction: number
  warm: number
  lowerWarm: number
  moving: boolean
  temperature: string
}) {
  const center = width / 2
  const lip = Math.round(width * .29)
  const boundary = height * upperFraction
  const wave = width + 40
  const surface = `c${wave * .29} -15 ${wave * .68} 15 ${wave} 0`
  const readoutWidth = Math.min(width - 13, 114)
  const readoutTop = height * .42
  const fill = (name: string) => `url(#${id}-${name})`
  const clip = `${id}-tank-bore`
  return (
    <g transform={`translate(${x} ${top})`}>
      <defs><clipPath id={clip}><rect width={width} height={height} rx={lip} /></clipPath></defs>
      <ellipse cx={center} cy={height + 14} rx={width * .71} ry="17" fill={fill('base')} />
      <rect x="-7" y="-7" width={width + 14} height={height + 14} rx={lip + 7} fill={fill('shell')} stroke="#a9c1e6" strokeOpacity=".36" />
      <rect x="-4" y="-4" width={width + 8} height={height + 8} rx={lip + 4} fill="#111b2c" />
      <g clipPath={`url(#${clip})`} aria-hidden="true">
        <rect width={width} height={height} fill={fill('cool')} />
        <rect y={boundary - 8} width={width} height={height - boundary + 8} fill="#aa6379" className="flow-layer" opacity={lowerWarm * .47} />
        <g transform={`translate(0 ${boundary})`}>
          <g className={moving ? 'tank-wave is-moving' : 'tank-wave'}>
            <path d={`M-20 0${surface}V${-boundary}h${-wave}Z`} fill={fill('warm')} className="flow-layer" opacity={warm} />
            <path d={`M-20 0${surface}`} stroke="#ffc3b1" strokeOpacity={.19 + warm * .27} strokeWidth="1.45" fill="none" />
          </g>
          <path d={`M-20 8${surface}`} stroke="#a3d8ff" strokeOpacity=".14" fill="none" />
        </g>
        {moving && <g className="tank-bubbles" fill="#d2eaff">
          <circle cx={width * .31} cy={height * .86} r="2" />
          <circle cx={width * .67} cy={height * .77} r="1.45" />
          <circle cx={width * .55} cy={height * .9} r="1.7" />
        </g>}
        <rect width={width} height={height} fill={fill('refraction')} />
        <path d={`M${width * .18} 30v${height - 60}`} stroke="#f3f8ff" strokeOpacity=".22" strokeLinecap="round" />
        {[.22, .31, .69, .78].map((fraction, index) => (
          <path key={fraction} d={`M${width - 13} ${height * fraction}h${index % 2 ? 3 : 6}`}
            stroke="#e9f3ff" strokeOpacity=".44" strokeLinecap="round" />
        ))}
      </g>
      <rect className="tank-outline" width={width} height={height} rx={lip} fill="none" stroke={fill('rim')} strokeWidth="1.35" />
      <path d={`M${center - 13} -3h26m-26 ${height + 6}h26`} fill="none" stroke="#cfdef0" strokeOpacity=".36" strokeLinecap="round" />
      <rect className="tank-temperature-display" x={center - readoutWidth / 2} y={readoutTop} width={readoutWidth} height="48" rx="14.5" fill={fill('readout')} />
      <text className="tank-temperature" data-testid="tank-temperature" x={center} y={readoutTop + 32} textAnchor="middle">
        {temperature}{temperature !== '—' && <tspan className="tank-temperature-unit">°C</tspan>}
      </text>
    </g>
  )
}

export function EnergyFlow({ config, state, language, onSelect, liveReading, solarEstimateKW }: {
  config: Config; state: SimulationState; language: Language; onSelect?: (name: FlowDetail) => void
  liveReading?: ControllerReading | null
  solarEstimateKW?: number
}) {
  const t = copy[language]
  const svg = useRef<SVGSVGElement>(null)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 555px)').matches)
  useEffect(() => {
    const element = svg.current
    if (!element) return
    const resize = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 525))
    resize.observe(element)
    return () => resize.disconnect()
  }, [])
  const reduceMotion = useMedia('(prefers-reduced-motion: reduce)')
  const id = useId()
  const w = compact ? 362 : 744
  const h = compact ? 354 : 374
  const center = w / 2
  const left = compact ? 59 : 108
  const right = w - left
  const tankWidth = compact ? 106 : 140
  const tankLeft = center - tankWidth / 2
  const tankRight = center + tankWidth / 2
  const top = compact ? 52 : 49
  const height = compact ? 223 : 247
  const y = compact ? [48, 150, 252, 92, 207] : [46, 155, 264, 89, 222]
  const ports = [top + 51, top + height * .55, top + height - 33, top + 55, top + height - 42]
  const live = liveReading !== undefined
  const livePump = liveReading?.heatPump?.status === 'live' ? liveReading.heatPump : null
  const liveTank = livePump?.tankC != null && Number.isFinite(livePump.tankC) ? livePump.tankC : null
  const metrics = live ? null : state.last
  const solar = live ? solarEstimateKW ?? 0 : metrics?.solarKW ?? 0
  const pump = metrics?.heatPumpOutputKW ?? 0
  const electric = metrics?.resistanceKW ?? 0
  const demand = metrics?.deliveredL ?? 0
  const tankReading = VirtualHeatPump.tankTemperature(state)
  const tankC = live ? liveTank : tankReading.value
  const temperature = tankC === null ? '—' : number(language, tankC, 1)
  const tr = (en: string, el: string) => language === 'el' ? el : en
  const temperatureSource = live ? 'iLetComfort' : t.simulated
  const warmAt = (temperatureC: number) => clamp(
    (temperatureC - config.tank.inletC - 5) / Math.max(12, config.household.showerC + 8 - config.tank.inletC), 0, 1)
  const value = (enabled: boolean, active: boolean, power: number) => enabled ? active ? `${number(language, power, 2)} kW` : t.standby : t.off
  const target = (name: FlowDetail) => onSelect ? () => onSelect(name) : undefined
  const pathTo = (start: number, end: number, fromY: number, toY: number) => {
    const distance = end - start
    return `M${start} ${fromY}C${start + distance * .49} ${fromY} ${end - distance * .48} ${toY} ${end} ${toY}`
  }
  const sources: FlowSource[] = [
    { name: 'solar', label: t.solar, x: left, y: y[0], port: [tankLeft, ports[0]], strength: solar > .005 ? solar / 3 : 0,
      shortLabel: language === 'el' ? 'Ηλιακός' : undefined, value: value(config.solar.enabled, solar > .005, solar) },
    { name: 'pump', label: t.pump, x: left, y: y[1], port: [tankLeft, ports[1]], strength: pump > .005 ? pump / 4 : 0,
      shortLabel: language === 'el' ? 'Αντλία' : undefined, value: value(config.heatPump.enabled, pump > .005, metrics?.heatPumpInputKW ?? 0),
      caption: pump > .005 && metrics ? `${number(language, pump, 1)} kW ${t.heatLabel} · COP ${number(language, metrics.heatPumpCOP, 1)}` : undefined },
    { name: 'resistance', label: t.resistance, x: left, y: y[2], port: [tankLeft, ports[2]], strength: electric > .005 ? electric / 4 : 0,
      value: value(config.resistance.enabled, electric > .005, electric) },
    { name: 'shower', label: t.shower, x: right, y: y[3], port: [tankRight, ports[3]], strength: demand > .01 ? demand / 70 : 0,
      value: demand > .01 ? `${number(language, demand, 1)} L` : t.standby },
    { name: 'cold', label: t.cold, x: right, y: y[4], port: [tankRight, ports[4]], strength: demand > .01 ? demand / 70 : 0,
      shortLabel: language === 'el' ? 'Κρύο νερό' : 'Cold water', value: `${number(language, config.tank.inletC)}°C` },
  ]
  if (live) {
    for (const source of sources) {
      source.value = '—'
      if (source.name === 'solar' && solarEstimateKW != null) {
        source.value = `≈ ${number(language, solarEstimateKW, 2)} kW`
      } else if (source.name === 'pump' && livePump?.dhwEnabled != null) {
        source.value = livePump.dhwEnabled ? tr('DHW on', 'ΖΝΧ ενεργό') : tr('DHW off', 'ΖΝΧ ανενεργό')
        source.strength = livePump.dhwEnabled ? .7 : 0
      } else if (source.name === 'resistance' && liveReading?.status === 'live' && liveReading.enabled != null) {
        source.value = liveReading.enabled ? tr('Relay on', 'Ρελέ ανοιχτό') : tr('Relay off', 'Ρελέ κλειστό')
        source.strength = liveReading.enabled ? .7 : 0
      }
    }
  }

  return (
    <svg ref={svg} className="flow-svg" data-compact={compact} viewBox={`0 0 ${w} ${h}`} aria-label={live ? tr('Equipment readings', 'Μετρήσεις συσκευών') : t.simulated} role="group">
      <FlowSurfaces id={id} />
      <g aria-hidden="true" fill="none">
        <ellipse cx={center} cy={h * .45} rx={compact ? 115 : 252} ry={h * .48} fill={`url(#${id}-halo)`} />
        <rect className="tank-field" x={tankLeft - 20} y={top - 20} width={tankWidth + 40} height={height + 40} rx={tankWidth * .42} />
        <rect className="tank-field tank-field--outer" x={tankLeft - 32} y={top - 30} width={tankWidth + 64} height={height + 60} rx={tankWidth * .51} />
      </g>
      {sources.map(({ name, x, y: nodeY, port: [portX, portY], strength }) => {
        const outward = name === 'shower'
        const edge = x + (x < center ? 25 : -25)
        const route = outward ? pathTo(portX, edge, portY, nodeY) : pathTo(edge, portX, nodeY, portY)
        return <Line key={name} path={route} name={name} strength={strength} animated={!reduceMotion} />
      })}
      <g className="flow-tank" role={onSelect ? 'button' : undefined} tabIndex={onSelect ? 0 : undefined}
        data-testid="flow-tank" aria-label={`${t.tank}, ${t.pumpTankReading}, ${tankC === null ? tr('unavailable', 'μη διαθέσιμη') : `${temperature}°C`}, ${temperatureSource}`}
        onClick={target('tank')} onKeyDown={onSelect ? (event) => activate(event, () => onSelect('tank')) : undefined}>
        <TankVessel id={id} x={tankLeft} top={top} width={tankWidth} height={height}
          upperFraction={config.tank.upperFraction} warm={live ? warmAt(liveTank ?? config.tank.inletC) : warmAt(state.tank.upperC)}
          lowerWarm={live ? warmAt(liveTank ?? config.tank.inletC) : warmAt(state.tank.lowerC) * (1 - .82 * clamp((state.tank.upperC - state.tank.lowerC) / 16, 0, 1))}
          moving={!reduceMotion && sources.some(({ strength }) => strength > 0)} temperature={temperature} />
        <text className="flow-node-label tank-label" textAnchor="middle" x={center} y={top + height + 36}>{t.tank}</text>
        <text className="flow-node-value tank-available" textAnchor="middle" x={center} y={top + height + 55}>
          {live ? liveTank === null ? tr('Reading unavailable', 'Μέτρηση μη διαθέσιμη') : tr('Live sensor', 'Ζωντανή μέτρηση')
            : `${number(language, usableWaterL(config, state.tank))} L ${t.waterLabel}`}
        </text>
      </g>
      {sources.map(({ name, port: [x, y], strength }) => (
        <circle key={name} cx={x + (x < center ? -7 : 7)} cy={y} r={strength > 0 ? 4.1 : 3.2}
          className={`tank-port${strength > 0 ? ' is-on' : ''}`} style={{ color: palette[name] }} aria-hidden="true" />
      ))}
      {sources.map(({ name, x, y, label, value, caption, shortLabel, strength }) => (
        <Node key={name} name={name} x={x} y={y} label={label} shortLabel={shortLabel} value={value}
          caption={caption} active={strength > 0} compact={compact} surface={`${id}-node`} onPress={target(name)} />
      ))}
    </svg>
  )
}

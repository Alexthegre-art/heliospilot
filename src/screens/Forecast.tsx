import { CalendarRange, CloudSun, RefreshCw, Sunrise, Sunset } from 'lucide-react';
import { useMemo, useState, type MouseEvent } from 'react';
import type { Language, ShellProps } from '../app/types';
import { STEP_MS } from '../core/config';
import { estimatedCOP } from '../core/physics';
import { demandSchedule, weatherAt } from '../core/time';
import type { PlanReason, PlanStep, WeatherHour } from '../core/types';
import { OPEN_METEO_LICENCE_URL, OPEN_METEO_URL, WEATHER_MODEL_NAMES } from '../weather';
import { dateKey, formatDate, formatNumber, formatTime, label, localized, shiftDate, type SecondaryKey } from './secondaryText';
import { Panel, ScreenTitle, Segmented, SelectField } from './secondaryUI';
import { BoxHeatingPlan } from '../components/BoxHeatingPlan';
import './secondary.css';

type Period = 'today' | 'tomorrow' | 'sevenDays';
type Metric = 'outdoor' | 'irradiance' | 'solarThermal' | 'cop' | 'tankTemperature' | 'demand';
type ChartValue = { value: number | null; low?: number; high?: number };
type Hour = {
  weather: WeatherHour;
  range: { lowTemp: number; highTemp: number; lowIrradiance: number; highIrradiance: number } | null;
  steps: PlanStep[];
  demandL: number;
  cop: number;
};

const HOUR_MS = 3_600_000;
const metrics: { id: Metric; unit: string }[] = [
  { id: 'outdoor', unit: '°C' }, { id: 'irradiance', unit: 'W/m²' }, { id: 'solarThermal', unit: 'kW' },
  { id: 'cop', unit: '' }, { id: 'tankTemperature', unit: '°C' }, { id: 'demand', unit: 'L' },
];
const reasonTexts: Record<PlanReason, [string, string]> = {
  ready: ['The tank can cover the upcoming demand.', 'Το δοχείο μπορεί να καλύψει την επόμενη ζήτηση.'],
  solar: ['The plan allows time for solar heat to reach the tank.', 'Το πλάνο αφήνει χρόνο για ηλιακή θέρμανση του δοχείου.'],
  warmer: ['The heat pump is planned for a warmer operating window.', 'Η αντλία προγραμματίζεται σε θερμότερο χρονικό διάστημα.'],
  cheap: ['The schedule uses a lower electricity tariff.', 'Το πρόγραμμα αξιοποιεί χαμηλότερη χρέωση ρεύματος.'],
  reduceLoss: ['The plan preserves heat by heating closer to demand.', 'Το πλάνο περιορίζει τις απώλειες ζεσταίνοντας το νερό πιο κοντά στη ζήτηση.'],
  heatPump: ['The heat pump supplies the planned heat.', 'Η αντλία θερμότητας παρέχει την προγραμματισμένη θερμότητα.'],
  boost: ['Resistance adds heat when the heat pump needs support.', 'Η αντίσταση προσθέτει θερμότητα όταν η αντλία χρειάζεται υποστήριξη.'],
  shortfall: ['The current plan predicts a hot water shortfall.', 'Το τρέχον πλάνο προβλέπει έλλειψη ζεστού νερού.'],
  urgent: ['The plan prioritizes the current hot water request.', 'Το πλάνο δίνει προτεραιότητα στο τρέχον αίτημα ζεστού νερού.'],
  conservative: ['The planner accounts for uncertainty in upcoming solar heat.', 'Το πλάνο λαμβάνει υπόψη την αβεβαιότητα της επερχόμενης ηλιοθερμίας.'],
  away: ['Recurring demand is paused during the household absence.', 'Η επαναλαμβανόμενη ζήτηση παύει κατά την απουσία.'],
};

function sumSteps(hour: Hour, prop: 'electricityKWh' | 'solarKWh'): number {
  return hour.steps.reduce((total, step) => total + step.metrics[prop], 0);
}

function chartValue(hour: Hour, metric: Metric): ChartValue {
  switch (metric) {
    case 'outdoor': return { value: hour.weather.temperatureC, low: hour.range?.lowTemp, high: hour.range?.highTemp };
    case 'irradiance': return { value: hour.weather.tiltedWm2, low: hour.range?.lowIrradiance, high: hour.range?.highIrradiance };
    case 'solarThermal': return { value: hour.steps.length ? sumSteps(hour, 'solarKWh') / (hour.steps.length / 4) : null };
    case 'cop': return { value: hour.cop };
    case 'tankTemperature': return { value: hour.steps.at(-1)?.tank.upperC ?? null };
    case 'demand': return { value: hour.demandL };
  }
}

function Plot({ language, values, activeIndex, onSelect, color, unit }: {
  language: Language; values: ChartValue[]; activeIndex: number; onSelect: (index: number) => void; color: string; unit: string;
}) {
  const total = values.length;
  const allValues = values.flatMap(({ value, low, high }) => [value, low, high]).filter((item): item is number => typeof item === 'number');
  const hasBand = values.some(({ low, high }) => low !== undefined && high !== undefined && Math.abs(high - low) > .001);
  if (!allValues.length) return <div className="secondary__plot"><p>{label(language, 'noChart')}</p></div>;
  const lower = Math.min(...allValues);
  const upper = Math.max(...allValues);
  const min = lower - Math.max((upper - lower) * .08, .1);
  const max = upper + Math.max((upper - lower) * .08, .1);
  const x = (index: number) => 2 + index * 596 / Math.max(1, total - 1);
  const y = (value: number) => 160 - (value - min) / (max - min) * 157;
  const traces: string[] = [];
  let trace = '';
  values.forEach(({ value }, index) => {
    if (value === null) {
      if (trace) traces.push(trace);
      trace = '';
      return;
    }
    trace += `${trace ? 'L' : 'M'}${x(index)} ${y(value)}`;
  });
  if (trace) traces.push(trace);
  const bandPoints = values.flatMap(({ low, high }, index) => low === undefined || high === undefined
    ? [] : [{ x: x(index), low: y(Math.min(low, high)), high: y(Math.max(low, high)) }]);
  const band = [
    ...bandPoints.map((point) => `${point.x},${point.high}`),
    ...bandPoints.reverse().map((point) => `${point.x},${point.low}`),
  ].join(' ');
  const selected = values[activeIndex]?.value;
  const choose = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.round((event.clientX - box.left) / box.width * (total - 1));
    onSelect(Math.max(0, Math.min(total - 1, index)));
  };
  return (
    <div className="secondary__plot" style={{ color }}>
      <div className="secondary__focus-axis"><span>{formatNumber(language, upper, 1)} {unit}</span><span>{formatNumber(language, lower, 1)} {unit}</span></div>
      <svg viewBox="0 0 600 164" preserveAspectRatio="none" aria-hidden="true" onClick={choose}>
        {[3, 42, 81, 120, 160].map((line) => <line key={line} x1={0} x2={600} y1={line} y2={line} stroke="var(--line, #e8eeee)" />)}
        {hasBand && <polygon points={band} fill="currentColor" opacity=".16" />}
        {traces.map((path, index) => <path key={index} d={path} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />)}
        <line x1={x(activeIndex)} x2={x(activeIndex)} y1={3} y2={160} stroke="currentColor" strokeDasharray="3 4" opacity=".66" />
        {selected != null && <line x1={x(activeIndex)} x2={x(activeIndex)} y1={y(selected)} y2={y(selected)} stroke="currentColor" strokeWidth={8} strokeLinecap="round" />}
      </svg>
    </div>
  );
}

export default function Forecast({ language, config, state, forecast, plan, refreshWeather, weatherLoading, weatherOverride, liveHousehold }: ShellProps) {
  const t = (key: SecondaryKey) => label(language, key);
  const timeZone = config.location.timeZone;
  const viewedAt = liveHousehold ? Date.now() : state.at;
  const viewedDay = dateKey(timeZone, viewedAt);
  const [period, setPeriod] = useState<Period>('today');
  const [selectedMetric, setMetric] = useState<Metric>(liveHousehold ? 'outdoor' : 'tankTemperature');
  const visibleMetrics = liveHousehold ? metrics.slice(0, 2) : metrics;
  const metric = liveHousehold && selectedMetric !== 'irradiance' ? 'outdoor' : selectedMetric;
  const [selectedAt, setSelectedAt] = useState<number | null>(null);
  const firstDay = shiftDate(viewedDay, period === 'tomorrow' ? 1 : 0);
  const lastDay = shiftDate(firstDay, period === 'sevenDays' ? 6 : 0);
  const hours = useMemo<Hour[]>(() => {
    const entries = forecast.hours.filter(({ at }) => {
      const key = dateKey(timeZone, at);
      return key >= firstDay && key <= lastDay;
    });
    const start = entries[0]?.at;
    if (start === undefined) return [];
    const duration = Math.ceil((entries[entries.length - 1].at + HOUR_MS - start) / STEP_MS);
    const demand = demandSchedule(config, start, duration);
    return entries.map((weather) => {
      const steps = plan.steps.filter((step) => step.at >= weather.at && step.at < weather.at + HOUR_MS);
      const begin = Math.round((weather.at - start) / STEP_MS);
      const low = weatherAt(forecast.conservative, weather.at);
      const high = weatherAt(forecast.optimistic, weather.at);
      const pumpSteps = steps.filter((step) => step.metrics.heatPumpCOP > 0);
      const cop = pumpSteps.length
        ? pumpSteps.reduce((total, step) => total + step.metrics.heatPumpCOP, 0) / pumpSteps.length
        : estimatedCOP(config.heatPump, steps.at(-1)?.tank.lowerC ?? state.tank.lowerC, weather);
      return {
        weather, steps, cop,
        demandL: steps.length === 4 ? steps.reduce((total, step) => total + step.demandL, 0) : demand.slice(begin, begin + 4).reduce((a, b) => a + b, 0),
        range: forecast.conservative.length && forecast.optimistic.length ? {
          lowTemp: low.temperatureC, highTemp: high.temperatureC, lowIrradiance: low.tiltedWm2, highIrradiance: high.tiltedWm2,
        } : null,
      };
    });
  }, [config, firstDay, forecast, lastDay, plan.steps, state.tank.lowerC, timeZone]);

  const requestedIndex = hours.findIndex(({ weather }) => weather.at === selectedAt);
  const currentIndex = hours.findIndex(({ weather }) => viewedAt >= weather.at && viewedAt < weather.at + HOUR_MS);
  const activeIndex = requestedIndex >= 0 ? requestedIndex : Math.max(0, currentIndex);
  const selected = hours[activeIndex];
  const select = (index: number) => setSelectedAt(hours[index]?.weather.at ?? null);
  const time = (at: number) => period === 'sevenDays' ? formatDate(language, timeZone, at) : formatTime(language, timeZone, at);
  const day = forecast.days.find(({ date }) => date === firstDay);
  const activity = {
    solar: (step: PlanStep) => step.metrics.solarKW > 0,
    heatPump: (step: PlanStep) => step.metrics.action.heatPump,
    resistance: (step: PlanStep) => step.metrics.action.resistance,
  };
  const sources = ['solar', 'heatPump', 'resistance'] as const;
  const binSize = period === 'sevenDays' ? 6 : 1;
  const activityBins = Array.from({ length: Math.ceil(hours.length / binSize) }, (_, index) => {
    const entries = hours.slice(index * binSize, (index + 1) * binSize);
    return { at: entries[0].weather.at, steps: entries.flatMap(({ steps }) => steps) };
  });
  const color = metric === 'irradiance' || metric === 'solarThermal' ? 'var(--amber, #d28925)' : 'var(--accent, #0b8175)';
  if (liveHousehold && (forecast.source === 'demo' || forecast.updatedAt === null || Date.now() - forecast.updatedAt > 6 * HOUR_MS)) {
    return <div className="secondary">
      <ScreenTitle title={t('forecast')} description={localized(language, 'Waiting for the latest forecast from the box.', 'Αναμονή για την τελευταία πρόγνωση από το box.')}>
        <button type="button" className="button secondary__button" disabled={weatherLoading} onClick={refreshWeather}>
          <RefreshCw size={17} aria-hidden="true" />{t(weatherLoading ? 'refreshing' : 'refresh')}
        </button>
      </ScreenTitle>
    </div>;
  }
  return (
    <div className="secondary">
      <ScreenTitle title={t('forecast')} description={t('forecastIntro')}>
        <button type="button" className="button secondary__button" disabled={weatherLoading} onClick={refreshWeather}>
          <RefreshCw size={17} aria-hidden="true" />{t(weatherLoading ? 'refreshing' : 'refresh')}
        </button>
      </ScreenTitle>
      <div className="secondary__row">
        <Segmented title={t('forecast')} options={(['today', 'tomorrow', 'sevenDays'] as const).map((value) => ({ value, label: t(value) }))}
          value={period} onChange={(value) => { setPeriod(value); setSelectedAt(null); }} />
        <span className="secondary__badge" data-level={forecast.confidence}>{weatherOverride
          ? localized(language, 'Adjusted weather', 'Ρύθμιση καιρού')
          : t(forecast.source === 'live' ? 'liveWeather' : forecast.source === 'cached' ? 'cachedWeather' : 'demoWeather')}</span>
      </div>
      <Panel title={t('weather')} icon={<CloudSun size={20} />}>
        <div className="secondary__row">
          <span className="secondary__badge" data-level={forecast.confidence}>{t('confidence')} · {t(forecast.confidence === 'medium' ? 'moderate' : forecast.confidence)}</span>
          {forecast.updatedAt !== null && <span className="secondary__note">{t('updated')} {formatDate(language, timeZone, forecast.updatedAt)} {formatTime(language, timeZone, forecast.updatedAt)}</span>}
        </div>
        <div className="secondary__chart">
          <SelectField title={localized(language, 'Chart metric', 'Μέτρηση γραφήματος')} value={metric} onChange={setMetric}
            options={visibleMetrics.map(({ id }) => ({ value: id, label: t(id) }))} />
          <Plot language={language} values={hours.map((hour) => chartValue(hour, metric))} activeIndex={activeIndex} onSelect={select} color={color}
            unit={metrics.find(({ id }) => id === metric)?.unit ?? ''} />
          {hours.length > 0 && (
            <div className="secondary__focus-axis" aria-hidden="true">
              {[0, .25, .5, .75, 1].map((fraction) => <span key={fraction}>{time(hours[Math.round((hours.length - 1) * fraction)].weather.at)}</span>)}
            </div>
          )}
          {(metric === 'outdoor' || metric === 'irradiance') && hours.some(({ range }) => range) && <span className="secondary__chart-key">{t('scenarioBand')}</span>}
        </div>
        {selected && (
          <label className="secondary__range">
            <span>{t('inspectHour')} · {formatDate(language, timeZone, selected.weather.at)} {formatTime(language, timeZone, selected.weather.at)}</span>
            <input type="range" min={0} max={Math.max(1, hours.length - 1)} value={activeIndex} disabled={hours.length < 2}
              aria-valuetext={`${formatDate(language, timeZone, selected.weather.at)} ${formatTime(language, timeZone, selected.weather.at)}`}
              onChange={(event) => select(event.target.valueAsNumber)} />
          </label>
        )}
        {period !== 'sevenDays' && day && (
          <div className="secondary__row">
            {day.sunrise != null && <span className="secondary__badge"><Sunrise size={15} aria-hidden="true" />&nbsp;{localized(language, 'Sunrise', 'Ανατολή')} {formatTime(language, timeZone, day.sunrise)}</span>}
            {day.sunset != null && <span className="secondary__badge"><Sunset size={15} aria-hidden="true" />&nbsp;{localized(language, 'Sunset', 'Δύση')} {formatTime(language, timeZone, day.sunset)}</span>}
          </div>
        )}
      </Panel>
      <div className="secondary__dashboard">
        {liveHousehold ? <BoxHeatingPlan language={language} timeZone={timeZone} /> : <Panel title={t('energyPlan')} icon={<CalendarRange size={20} />}>
          {hours.some(({ steps }) => steps.length) ? (
            <div className="secondary__activity">
              {sources.map((source) => (
                <div className="secondary__activity-row" key={source}>
                  <span>{t(source)}</span>
                  <div className="secondary__activity-track" data-source={source} aria-hidden="true" style={{ gridTemplateColumns: `repeat(${activityBins.length}, minmax(0, 1fr))` }}>
                    {activityBins.map(({ at, steps }, index) => (
                      <i key={at} data-active={steps.some(activity[source])} data-selected={index === Math.floor(activeIndex / binSize)} />
                    ))}
                  </div>
                  <span className="secondary__assistive">{selected?.steps.length ? t(selected.steps.some(activity[source]) ? 'active' : 'standby') : t('empty')}</span>
                </div>
              ))}
            </div>
          ) : <p className="secondary__note">{t('noPlanHour')}</p>}
          {selected?.steps.length ? (
            <>
              <p className="secondary__note">{localized(language, ...reasonTexts[plan.reason])}</p>
              <dl className="secondary__reading">
                {sources.map((source) => <div key={source}><dt>{t(source)}</dt><dd>{t(selected.steps.some(activity[source]) ? 'active' : 'standby')}</dd></div>)}
                <div><dt>{t('hourEnergy')}</dt><dd>{formatNumber(language, sumSteps(selected, 'electricityKWh'), 2)} kWh</dd></div>
              </dl>
            </>
          ) : selected && hours.some(({ steps }) => steps.length) ? <p className="secondary__note">{t('noPlanHour')}</p> : null}
        </Panel>}
        {selected && (
          <Panel title={`${t('hourlyDetails')} · ${formatTime(language, timeZone, selected.weather.at)}`}>
            <dl className="secondary__reading">
              {visibleMetrics.map(({ id, unit }) => {
                const { value } = chartValue(selected, id);
                return <div key={id}><dt>{t(id)}</dt><dd>{value === null ? '—' : `${formatNumber(language, value, id === 'solarThermal' || id === 'cop' ? 2 : 1)}${unit && ` ${unit}`}`}</dd></div>;
              })}
              <div><dt>{localized(language, 'Cloud cover', 'Νεφοκάλυψη')}</dt><dd>{formatNumber(language, selected.weather.cloudCoverPct)}%</dd></div>
              <div><dt>{localized(language, 'Wind speed', 'Ταχύτητα ανέμου')}</dt><dd>{formatNumber(language, selected.weather.windKmh, 1)} km/h</dd></div>
              <div><dt>{localized(language, 'Humidity', 'Υγρασία')}</dt><dd>{formatNumber(language, selected.weather.humidityPct)}%</dd></div>
              {selected.steps.some(({ temperatureTarget }) => temperatureTarget) && <div>
                <dt>{localized(language, 'Scheduled tank target', 'Προγραμματισμένος στόχος δοχείου')}</dt>
                <dd>{Array.from(new Set(selected.steps.flatMap(({ temperatureTarget }) => temperatureTarget ? [temperatureTarget.targetC] : [])))
                  .map((target) => `${formatNumber(language, target)}°C`).join(' · ')}</dd>
              </div>}
            </dl>
          </Panel>
        )}
      </div>
      <div className="secondary__stack">
        {weatherOverride && <p className="secondary__note">{localized(language, 'Simulation Lab adjustments are applied to the forecast.', 'Στην πρόγνωση έχουν εφαρμοστεί οι ρυθμίσεις του εργαστηρίου.')}</p>}
        {forecast.models.includes('revised') && <p className="secondary__note">{localized(language, 'The preset forecast was revised at midday.', 'Η πρόγνωση του σεναρίου αναθεωρήθηκε το μεσημέρι.')}</p>}
        {forecast.source !== 'demo' && forecast.models.length > 0 && <p className="secondary__note">{t('weatherModels')} · {forecast.models.map((id) => WEATHER_MODEL_NAMES[id] ?? id).join(' · ')}. {t('modelWeightsNote')}</p>}
        {forecast.estimatedFields?.length ? <p className="secondary__note">{localized(language, 'Some weather inputs were estimated.', 'Ορισμένες μεταβλητές καιρού έχουν εκτιμηθεί.')}</p> : null}
        {forecast.source !== 'demo' && <p className="secondary__note">
          {localized(language, 'Hourly values aligned and models blended.', 'Οι ωριαίες τιμές ευθυγραμμίστηκαν και τα μοντέλα συνδυάστηκαν.')}
          {' '}<a href={OPEN_METEO_URL} target="_blank" rel="noreferrer">{t('attribution')}</a>{' · '}
          <a href={OPEN_METEO_LICENCE_URL} target="_blank" rel="noreferrer">CC BY 4.0</a>
        </p>}
      </div>
    </div>
  );
}

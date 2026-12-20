import { Activity, ChartNoAxesCombined, CircleGauge, Droplets, Sun, Zap } from 'lucide-react';
import { useState } from 'react';
import type { Language, ShellProps } from '../app/types';
import { addMetrics, blankMetrics, costSavingsEUR, effectiveCOP, hasEquivalentService, savingsKWh, savingsPercent, servicePercent, temperatureCompliancePercent } from '../core';
import type { ComparisonResult, DayMetrics, StrategyId } from '../core/types';
import { PerformanceHistory } from '../components/PerformanceHistory';
import { BoxActivity } from '../components/BoxActivity';
import { BoxDecisionHistory } from '../components/BoxDecisionHistory';
import { BoxHeatingPlan } from '../components/BoxHeatingPlan';
import { dateKey, formatMoney, formatNumber, label, locale, localized, shiftDate, type SecondaryKey } from './secondaryText';
import { LabLink, Panel, ScreenTitle, Segmented, SelectField } from './secondaryUI';
import './secondary.css';

type Range = 'day' | 'week' | 'month';
const strategies: Record<StrategyId, [string, string]> = {
  electric: ['Electric resistance only', 'Μόνο ηλεκτρική αντίσταση'],
  fixed: ['Fixed heat pump 18:00–20:00', 'Σταθερή αντλία 18:00–20:00'],
  extended: ['Extended heat pump 17:00–23:00', 'Παρατεταμένη αντλία 17:00–23:00'],
  reactive: ['Reactive thermostat', 'Συμβατικός θερμοστάτης'],
  solarReactive: ['Solar + reactive thermostat', 'Ηλιοθερμία + συμβατικός θερμοστάτης'],
  predictive: ['Solar + HelioPilot', 'Ηλιοθερμία + HelioPilot'],
};

function strategyName(language: Language, id: StrategyId) {
  return localized(language, ...strategies[id]);
}

function equipmentName(language: Language, equipment: ComparisonResult['equipment'], config: ShellProps['config']) {
  const { solar, heatPump, resistance } = config;
  const equipmentKeys: SecondaryKey[] = [];
  if (equipment === 'solarHybrid' && solar.enabled) equipmentKeys.push('solar');
  if (equipment !== 'resistance' && heatPump.enabled) equipmentKeys.push('heatPump');
  if (equipment !== 'heatPump' && resistance.enabled) equipmentKeys.push('resistance');
  return equipmentKeys.length
    ? equipmentKeys.map((key) => label(language, key)).join(' + ')
    : localized(language, 'No enabled heat sources', 'Χωρίς ενεργές πηγές θέρμανσης');
}

function ComparableSavings({ language, baseline, predictive }: {
  language: Language; baseline: ComparisonResult; predictive: ComparisonResult;
}) {
  const savings = savingsPercent(baseline, predictive);
  if (savings !== null) return <strong>{formatNumber(language, savings, 1)}%</strong>;
  return <span>{!hasEquivalentService(baseline, predictive)
    ? localized(language, 'Comparable comfort was not achieved', 'Δεν επιτεύχθηκε ισοδύναμη άνεση')
    : label(language, 'zeroBaseline')}</span>;
}

function MetricDetails({ language, metrics, showService = false }: { language: Language; metrics: DayMetrics; showService?: boolean }) {
  const t = (key: SecondaryKey) => label(language, key);
  const format = (value: number, precision = 2) => formatNumber(language, value, precision);
  const cop = effectiveCOP(metrics);
  const data: [SecondaryKey, string][] = [
    ['electricity', `${format(metrics.electricityKWh)} kWh`],
    ['deliveredThermal', `${format(metrics.solarKWh + metrics.heatPumpKWh + metrics.resistanceKWh)} kWh`],
    ['deliveredWater', `${format(metrics.deliveredL, 1)} L · ${format(metrics.thermalDeliveredKWh)} kWh`],
    ['solarContribution', `${format(metrics.solarKWh)} kWh`],
    ['heatPumpThermal', `${format(metrics.heatPumpKWh)} kWh`],
    ['resistanceThermal', `${format(metrics.resistanceKWh)} kWh`],
    ['effectiveCop', cop === null ? '—' : format(cop)],
    ['totalCost', formatMoney(language, metrics.costEUR)],
    ['losses', `${format(metrics.lossKWh)} kWh`],
    ['solarHours', `${format(metrics.solarHours)} ${t('hoursUnit')}`],
    ['pumpHours', `${format(metrics.heatPumpHours)} ${t('hoursUnit')}`],
    ['resistanceHours', `${format(metrics.resistanceHours)} ${t('hoursUnit')}`],
    ['shortfall', `${format(metrics.unmetL, 1)} L`],
  ];
  if (showService) data.push(['hotWaterAvailability', metrics.requestedL > 0 ? `${format(servicePercent(metrics), 1)}%` : t('noDemand')]);
  return (
    <dl className="secondary__reading">
      {data.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}
      {temperatureCompliancePercent(metrics) !== null && <div>
        <dt>{localized(language, 'Temperature compliance', 'Συμμόρφωση θερμοκρασίας')}</dt>
        <dd>{format(temperatureCompliancePercent(metrics)!, 1)}%</dd>
      </div>}
    </dl>
  );
}

function History({ language, range, day, history, state }: Pick<ShellProps, 'language' | 'history' | 'state'> & { range: Range; day: string }) {
  const t = (key: SecondaryKey) => label(language, key);
  const [picked, setPicked] = useState<string | null>(null);
  const length = range === 'week' ? 7 : range === 'month' ? 30 : 1;
  const rows = Array.from({ length }, (_, index) => {
    const date = shiftDate(day, index - length + 1);
    return { date, metrics: state.ledger[date] ?? history[date] };
  });
  const available = rows.filter(({ metrics }) => metrics !== undefined);
  const active = available.find(({ date }) => date === picked) ?? available.at(-1);
  const max = Math.max(1, ...available.map(({ metrics }) => metrics.electricityKWh));
  const dateLabel = (date: string) => new Intl.DateTimeFormat(locale(language), {
    day: 'numeric', month: 'short', timeZone: 'UTC',
  }).format(new Date(`${date}T12:00Z`));
  if (!available.length) return <p className="secondary__note">{t('noHistory')}</p>;
  if (range === 'day' && active) {
    const figures: { name: SecondaryKey; value: number; color: string }[] = [
      { name: 'solar', value: active.metrics.solarKWh, color: 'var(--amber, #cc8120)' },
      { name: 'heatPump', value: active.metrics.heatPumpKWh, color: 'var(--success, #24a476)' },
      { name: 'resistance', value: active.metrics.resistanceKWh, color: 'var(--violet, #9367ce)' },
    ];
    const maxThermal = Math.max(1, ...figures.map(({ value }) => value));
    return (
      <div className="secondary__stack">
        <p className="secondary__note">{t('deliveredThermal')} · {dateLabel(active.date)}</p>
        <div className="secondary__bars">
          {figures.map(({ name, value, color }) => (
            <div key={name}>
              <span>{t(name)}</span><strong>{formatNumber(language, value, 2)} kWh</strong>
              <i aria-hidden="true" style={{ width: `${value / maxThermal * 100}%`, background: color }} />
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="secondary__chart" aria-label={t('electricity')}>
      <div className="secondary__history-plot">
        {rows.map(({ date, metrics }) => (
          <button key={date} type="button" disabled={!metrics} aria-pressed={date === active?.date}
            aria-label={`${dateLabel(date)} · ${metrics ? `${formatNumber(language, metrics.electricityKWh, 2)} kWh` : t('empty')}`}
            onClick={() => setPicked(date)}>
            <i aria-hidden="true" style={{ height: `${(metrics?.electricityKWh ?? 0) / max * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="secondary__focus-axis" aria-hidden="true"><span>{dateLabel(rows[0].date)}</span><span>{dateLabel(day)}</span></div>
      {active && <p className="secondary__note" aria-live="polite">{dateLabel(active.date)} · <strong>{formatNumber(language, active.metrics.electricityKWh, 2)} kWh</strong></p>}
    </div>
  );
}

export default function Insights({ language, state, config, history, samples, compare, navigate, liveHousehold }: ShellProps) {
  const t = (key: SecondaryKey) => label(language, key);
  const tr = (en: string, el: string) => localized(language, en, el);
  const [range, setRange] = useState<Range>('day');
  const [baselineId, setBaselineId] = useState<StrategyId>('solarReactive');
  const [results, setResults] = useState<ComparisonResult[] | null>(null);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const today = dateKey(config.location.timeZone, state.at);
  const count = range === 'week' ? 7 : range === 'month' ? 30 : 1;
  const dates = Array.from({ length: count }, (_, days) => shiftDate(today, -days));
  const total = dates.reduce((sum, date) => addMetrics(sum, state.ledger[date] ?? history[date] ?? blankMetrics()), blankMetrics());
  const baseline = results?.find(({ id }) => id === baselineId);
  const reactive = results?.find(({ id }) => id === 'reactive');
  const solarReactive = results?.find(({ id }) => id === 'solarReactive');
  const predictive = results?.find(({ id }) => id === 'predictive');
  const savedEnergy = solarReactive && predictive ? savingsKWh(solarReactive, predictive) : null;
  const savedCost = solarReactive && predictive ? costSavingsEUR(solarReactive, predictive) : null;
  const run = async () => {
    setRunning(true);
    setFailed(false);
    try {
      setResults(await compare());
    } catch {
      setFailed(true);
    } finally {
      setRunning(false);
    }
  };
  const stats = [
    { title: t('electricity'), icon: <Zap size={19} />, value: `${formatNumber(language, total.electricityKWh, 2)} kWh` },
    { title: t('solarContribution'), icon: <Sun size={19} />, value: `${formatNumber(language, total.solarKWh, 2)} kWh` },
    { title: t('hotWaterAvailability'), icon: <Droplets size={19} />, value: total.requestedL > 0 ? `${formatNumber(language, servicePercent(total), 1)}%` : t('noDemand') },
    { title: t('totalCost'), icon: <Activity size={19} />, value: formatMoney(language, total.costEUR) },
  ];
  if (liveHousehold) return <div className="secondary">
    <ScreenTitle title={tr('Box history', 'Ιστορικό box')} />
    <BoxHeatingPlan language={language} timeZone={config.location.timeZone} />
    <BoxDecisionHistory language={language} timeZone={config.location.timeZone} />
    <BoxActivity language={language} timeZone={config.location.timeZone} />
  </div>;
  return (
    <div className="secondary">
      <ScreenTitle title={tr('Scenario comparison', 'Σύγκριση σεναρίων')} description={tr('Simulated consumption, cost and hot-water service.', 'Προσομοιωμένη κατανάλωση, κόστος και επάρκεια ζεστού νερού.')} />
      <Segmented title={t('consumptionHistory')} options={(['day', 'week', 'month'] as const).map((value) => ({ value, label: t(value) }))}
        value={range} onChange={setRange} />
      <div className="secondary__stat-grid">
        {stats.map(({ title, icon, value }) => (
          <div className="secondary__stat" key={title}>{icon}<span>{title}</span><strong>{value}</strong></div>
        ))}
      </div>
      <div className="secondary__dashboard">
        <Panel title={t('consumptionHistory')} icon={<ChartNoAxesCombined size={20} />}>
          <History language={language} range={range} day={today} history={history} state={state} />
        </Panel>
        <Panel title={localized(language, 'Energy breakdown', 'Ανάλυση ενέργειας')} icon={<CircleGauge size={20} />}>
          <MetricDetails language={language} metrics={total} />
        </Panel>
      </div>
      <PerformanceHistory language={language} config={config} samples={samples} history={history} />
      <Panel title={t('compare')} description={tr('Conventional heating and HelioPilot use the same equipment, weather, tariff and demand.', 'Η συμβατική θέρμανση και το HelioPilot χρησιμοποιούν ίδιο εξοπλισμό, καιρό, χρέωση και ζήτηση.')} icon={<ChartNoAxesCombined size={20} />}>
        <div className="secondary__row">
          <button type="button" className="button button--primary secondary__button" disabled={running}
            onClick={() => { void run(); }}>{t(running ? 'comparing' : results === null ? 'runComparison' : 'reRunComparison')}</button>
        </div>
        {running && <p className="secondary__note" role="status">{t('working')}</p>}
        {failed && <p className="secondary__error" role="alert">{t('comparisonError')}</p>}
        {baseline && predictive && results && (
          <>
            {solarReactive && <>
              <div className="comparison-pair">
                {[solarReactive, predictive].map((result) => <div key={result.id}>
                  <h3>{result.id === 'predictive' ? tr('With HelioPilot', 'Με HelioPilot') : tr('Conventional', 'Συμβατική θέρμανση')}</h3>
                  <strong>{formatNumber(language, result.electricityKWh, 2)} kWh</strong>
                  <span>{formatMoney(language, result.costEUR)}</span>
                  <small>{temperatureCompliancePercent(result) === null
                    ? `${formatNumber(language, result.servicePct, 1)}% ${t('demandMet')}`
                    : `${formatNumber(language, temperatureCompliancePercent(result)!, 1)}% ${tr('temperature compliance', 'συμμόρφωση θερμοκρασίας')}`}</small>
                </div>)}
              </div>
              <dl className="secondary__reading">
                <div><dt>{tr('Electricity saved', 'Εξοικονόμηση ρεύματος')}</dt><dd>{savedEnergy === null ? '—' : `${formatNumber(language, savedEnergy, 2)} kWh`}</dd></div>
                <div><dt>{tr('Cost saved', 'Εξοικονόμηση κόστους')}</dt><dd>{savedCost === null ? '—' : formatMoney(language, savedCost)}</dd></div>
              </dl>
              {savedEnergy === null && <p className="secondary__note">{tr('Both strategies must meet the temperature requirements and deliver the same amount of hot water before savings can be compared.', 'Για τη σύγκριση εξοικονόμησης, και οι δύο στρατηγικές πρέπει να καλύπτουν τους στόχους θερμοκρασίας και να παρέχουν την ίδια ποσότητα ζεστού νερού.')}</p>}
            </>}
            <details className="secondary__disclosure">
              <summary>{tr('Other strategies and metrics', 'Άλλες στρατηγικές και μετρήσεις')}</summary>
              <div className="secondary__disclosure-content secondary__stack">
            <SelectField title={t('compareBaseline')} value={baselineId} onChange={setBaselineId}
              options={results.filter(({ id }) => id !== 'predictive').map(({ id }) => ({ value: id, label: strategyName(language, id) }))} />
            <dl className="secondary__reading">
              <div><dt>{t('simulatedSavings')}</dt><dd><ComparableSavings language={language} baseline={baseline} predictive={predictive} /></dd></div>
              {reactive && solarReactive && config.solar.enabled && (
                <div><dt>{t('solarLift')}</dt><dd><ComparableSavings language={language} baseline={reactive} predictive={solarReactive} /></dd></div>
              )}
              {solarReactive && (
                <div><dt>{t('predictiveLift')}</dt><dd><ComparableSavings language={language} baseline={solarReactive} predictive={predictive} /></dd></div>
              )}
            </dl>
            <div className="secondary__comparison-rows">
              {results.map((result) => (
                <details key={result.id} className="secondary__disclosure" data-predictive={result.id === 'predictive'}>
                  <summary>
                    {strategyName(language, result.id)}
                    <small>{formatNumber(language, result.electricityKWh, 2)} kWh · {result.requestedL > 0 ? `${formatNumber(language, result.servicePct, 1)}% ${t('demandMet')}` : t('noDemand')}</small>
                  </summary>
                  <div className="secondary__disclosure-content secondary__stack">
                    <p className="secondary__note">{t('equipment')} · {equipmentName(language, result.equipment, config)}</p>
                    <MetricDetails language={language} metrics={result} showService />
                  </div>
                </details>
              ))}
            </div>
              </div>
            </details>
          </>
        )}
      </Panel>
      <LabLink language={language} onClick={() => navigate('lab')} />
    </div>
  );
}

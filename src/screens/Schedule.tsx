import { CalendarClock, Droplet, ShowerHead, Users, Zap } from 'lucide-react';
import type { ShellProps } from '../app/types';
import type { DemandWindow } from '../core/types';
import { HouseholdFields } from './Settings';
import { TemperatureWindowFields } from '../components/TemperatureWindowFields';
import { BoxHeatingPlan } from '../components/BoxHeatingPlan';
import { AddButton, DrawControl, Panel, RemoveButton, ScreenTitle } from './secondaryUI';
import { formatNumber, formatTime, label, localized, type SecondaryKey } from './secondaryText';
import './secondary.css';

export default function Schedule(props: ShellProps) {
  const { config, language, state, plan, planning, urgentL, requestBoost, cancelBoost, busy, pendingDrawL, addDraw, step, setConfig } = props;
  const { timeZone } = config.location;
  const { household } = config;
  const t = (key: SecondaryKey) => label(language, key);
  const setWindows = (windows: DemandWindow[]) => setConfig({ ...config, household: { ...household, windows } });
  const updateWindow = (id: string, patch: Partial<DemandWindow>) =>
    setWindows(household.windows.map((window) => window.id === id ? { ...window, ...patch } : window));
  const prioritySteps = plan.steps.filter((step) => plan.readyAt === null || step.at < plan.readyAt);
  const priorityKWh = prioritySteps.reduce((total, step) => total + step.metrics.electricityKWh, 0);
  const prioritySources: SecondaryKey[] = [];
  if (prioritySteps.some((step) => step.metrics.solarKW > 0)) prioritySources.push('solar');
  if (prioritySteps.some((step) => step.metrics.action.heatPump)) prioritySources.push('heatPump');
  if (prioritySteps.some((step) => step.metrics.action.resistance)) prioritySources.push('resistance');
  const boostBaseline = props.boostBaselineKWh;
  const boostEstimate = boostBaseline == null ? priorityKWh : plan.electricityKWh - boostBaseline;

  return (
    <div className="secondary">
      <ScreenTitle title={t('schedule')} />
      <div className="secondary__dashboard">
        <Panel title={t('householdWindows')} icon={<CalendarClock size={20} />}>
          {household.windows.map((window, index) => (
            <div className="secondary__window" key={window.id}>
              <div className="secondary__window-head">
                <strong>{localized(language, `Hot water window ${index + 1}`, `Διάστημα ζεστού νερού ${index + 1}`)}</strong>
                <RemoveButton title={t('removeWindow')} onClick={() => setWindows(household.windows.filter(({ id }) => id !== window.id))} />
              </div>
              <TemperatureWindowFields language={language} window={window} change={(patch) => updateWindow(window.id, patch)} />
            </div>
          ))}
          <div>
            <AddButton title={t('addWindow')} onClick={() => setWindows([
              ...household.windows, { id: crypto.randomUUID(), days: [1, 2, 3, 4, 5, 6, 0], start: '07:00', end: '09:00', targetC: 55 },
            ])} />
          </div>
          {props.liveHousehold && props.canShareSetup && <div>
            <button type="button" className="button secondary__button" disabled={props.sharedSetupStatus === 'saving' || props.sharedSetupStatus === 'conflict'} onClick={props.saveSharedSetup}>
              {localized(language, 'Save setup for admin', 'Αποθήκευση setup για admin')}
            </button>
            {props.sharedSetupStatus === 'saved' && <p className="secondary__note" role="status">{localized(language, 'Saved. A changed schedule needs local activation.', 'Αποθηκεύτηκε. Αλλαγή προγράμματος χρειάζεται τοπική ενεργοποίηση.')}</p>}
            {props.sharedSetupStatus === 'failed' && <p className="secondary__error" role="alert">{localized(language, 'Could not save the schedule.', 'Το πρόγραμμα δεν αποθηκεύτηκε.')}</p>}
            {props.sharedSetupStatus === 'conflict' && <button type="button" className="button secondary__button" onClick={props.resetSetup}>
              {localized(language, 'Load current setup', 'Φόρτωση τρέχοντος setup')}
            </button>}
          </div>}
        </Panel>
        {props.liveHousehold && props.canShareSetup && <BoxHeatingPlan language={language} timeZone={timeZone} />}
        {!props.liveHousehold && <Panel title={t('hotNow')} description={t('hotNowIntro')} icon={<ShowerHead size={20} />}>
          {urgentL <= 0 ? (
            <button type="button" className="button button--primary secondary__button" disabled={busy || planning} onClick={requestBoost}>
              <Zap size={17} aria-hidden="true" />{t('hotNow')}
            </button>
          ) : (
            <>
              {planning ? <p role="status">{t('working')}</p> : (
                <dl className="secondary__reading" aria-label={t('boostResult')} aria-live="polite">
                  <div>
                    <dt>{t('readyAt')}</dt>
                    <dd>{plan.readyAt === null ? t('empty') : plan.readyAt <= state.at ? t('ready') : formatTime(language, timeZone, plan.readyAt)}</dd>
                  </div>
                  <div>
                    <dt>{boostBaseline == null ? t('hourEnergy') : t('additionalElectricity')}</dt>
                    <dd>{formatNumber(language, boostEstimate, 2)} kWh</dd>
                  </div>
                  <div><dt>{t('equipmentPlanned')}</dt><dd>{prioritySources.length ? prioritySources.map(t).join(', ') : t('noExtraHeat')}</dd></div>
                  {plan.shortfallL > 0 && <div><dt>{t('shortfall')}</dt><dd>{formatNumber(language, plan.shortfallL, 1)} L</dd></div>}
                </dl>
              )}
              <button type="button" className="button secondary__button" onClick={cancelBoost}>{localized(language, 'Cancel priority request', 'Ακύρωση αιτήματος προτεραιότητας')}</button>
            </>
          )}
        </Panel>}
      </div>
      <details className="secondary__disclosure schedule-advanced">
        <summary>{props.liveHousehold ? t('household') : localized(language, 'Advanced demand and simulation', 'Προχωρημένη ζήτηση και προσομοίωση')}</summary>
        <div className="secondary__disclosure-content secondary__dashboard">
          <Panel title={t('household')} icon={<Users size={20} />}>
            <HouseholdFields language={language} household={household} timeZone={timeZone} onChange={(household) => setConfig({ ...config, household })} />
          </Panel>
          {!props.liveHousehold && <Panel title={t('unexpectedDraw')} description={t('unexpectedDrawIntro')} icon={<Droplet size={20} />}>
            <DrawControl language={language} onDraw={addDraw} pendingDrawL={pendingDrawL} disabled={busy} />
            {pendingDrawL > 0 && <button type="button" className="button secondary__button" disabled={busy || planning} onClick={step}>{t('step')}</button>}
          </Panel>}
        </div>
      </details>
    </div>
  );
}

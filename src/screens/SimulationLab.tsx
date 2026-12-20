import { ArrowDownToLine, ArrowRight, CloudSun, Droplet, FastForward, FlaskConical, Gauge, Pause, Play, RotateCcw, Thermometer, Timer } from 'lucide-react';
import { useState } from 'react';
import { WeatherPlanScenarios } from '../components/WeatherPlanScenarios';
import type { Language, ShellProps, Speed, WeatherOverride } from '../app/types';
import { endOfDay, localTimeOnDay, presetIds, startOfDay, STEP_MS, usableWaterL, type PresetId } from '../core';
import { formatDate, formatNumber, formatTime, label, localized, type SecondaryKey } from './secondaryText';
import { DrawControl, Panel, ScreenTitle, Segmented, SelectField, TimeInput } from './secondaryUI';
import './secondary.css';

const names: Record<PresetId, [string, string]> = {
  sunnySummer: ['Sunny summer day', 'Ηλιόλουστη καλοκαιρινή ημέρα'],
  sunnyWinter: ['Sunny winter day', 'Ηλιόλουστη χειμερινή ημέρα'],
  cloudyWinter: ['Cloudy winter day', 'Συννεφιασμένη χειμερινή ημέρα'],
  eveningDrop: ['Rapid evening temperature drop', 'Απότομη βραδινή πτώση θερμοκρασίας'],
  demandSpike: ['Unexpected increase in demand', 'Απρόσμενη αύξηση ζήτησης'],
  missedDeadline: ['Heat pump unable to meet the deadline', 'Η αντλία αδυνατεί να καλύψει την προθεσμία'],
  changingForecast: ['Forecast changes during the day', 'Αλλαγή πρόγνωσης μέσα στην ημέρα'],
  noSolar: ['No available solar energy', 'Χωρίς διαθέσιμη ηλιακή ενέργεια'],
  cheapTariff: ['Lower-cost electricity hours', 'Ώρες χαμηλής χρέωσης ρεύματος'],
  cloudyStretch: ['Several consecutive cloudy days', 'Διαδοχικές συννεφιασμένες ημέρες'],
  splitWindows: ['Morning and evening targets', 'Πρωινός και βραδινός στόχος'],
  backToBackDraws: ['Three unexpected draws', 'Τρεις διαδοχικές έκτακτες καταναλώσεις'],
  humidFrost: ['Humid frost and defrost', 'Υγρός παγετός και αποπάγωση'],
  priceSpike: ['Electricity price spike', 'Απότομη αύξηση χρέωσης ρεύματος'],
  solarUncertainty: ['Uncertain solar gain', 'Αβεβαιότητα στην ηλιακή θέρμανση'],
  lateCloudBreak: ['Unexpected afternoon sunshine', 'Απρόσμενος απογευματινός ήλιος'],
  lateRecovery: ['Cold tank just before demand', 'Κρύο δοχείο λίγο πριν τη ζήτηση'],
};

const descriptions: Partial<Record<PresetId, [string, string]>> = {
  splitWindows: ['52°C at 07:00 and 55°C at 20:00, with cheap electricity overnight.', '52°C στις 07:00 και 55°C στις 20:00, με χαμηλή χρέωση τη νύχτα.'],
  backToBackDraws: ['Extra draws arrive at 17:00, 17:45 and 18:15 before the 20:00 target.', 'Έκτακτες καταναλώσεις στις 17:00, 17:45 και 18:15 πριν από τον στόχο των 20:00.'],
  humidFrost: ['High humidity near freezing reduces pump efficiency during defrost.', 'Η υψηλή υγρασία κοντά στο μηδέν μειώνει την απόδοση της αντλίας λόγω αποπάγωσης.'],
  priceSpike: ['The 17:00–21:00 rate is €0.75/kWh. Midday electricity costs €0.07/kWh.', 'Στις 17:00–21:00 η χρέωση είναι 0,75 €/kWh. Το μεσημέρι πέφτει στα 0,07 €/kWh.'],
  solarUncertainty: ['The forecast models disagree on how much heat the solar collector will deliver.', 'Τα σενάρια πρόγνωσης διαφέρουν στο πόση θερμότητα θα αποδώσει ο ηλιακός συλλέκτης.'],
  lateCloudBreak: ['At 13:00, a new forecast predicts sunshine after a cloudy morning.', 'Στις 13:00 έρχεται πρόγνωση για ηλιοφάνεια μετά από συννεφιασμένο πρωινό.'],
  lateRecovery: ['The simulation starts at 18:45 with a cold tank and a 55°C target at 20:00.', 'Η προσομοίωση ξεκινά στις 18:45 με κρύο δοχείο και στόχο 55°C στις 20:00.'],
};

const overrideFields: { id: keyof WeatherOverride; title: SecondaryKey; min: number; max: number; step: number }[] = [
  { id: 'temperatureC', title: 'outdoor', min: -60, max: 70, step: .1 },
  { id: 'tiltedWm2', title: 'irradiance', min: 0, max: 1400, step: 1 },
  { id: 'cloudCoverPct', title: 'cloudCover', min: 0, max: 100, step: 1 },
];

const speeds = ['1', '10', '60', '120'] as const;

function presetName(language: Language, id: string | null): string {
  if (!id || !(id in names)) return '';
  return localized(language, ...names[id as PresetId]);
}

export default function SimulationLab(props: ShellProps) {
  const {
    language, config, state, presetId, weatherOverride, planning, playing, busy, pendingDrawL,
    simulationStartAt, speed, play, pause, step, restart, jumpTo, completeDay, applyPreset, clearPreset, setSpeed,
    setTank, setWeatherOverride, addDraw, navigate,
  } = props;
  const t = (key: SecondaryKey) => label(language, key);
  const [pickedPreset, setPickedPreset] = useState<PresetId>(
    presetIds.includes(presetId as PresetId) ? presetId as PresetId : presetIds[0],
  );
  const [pickedAt, setPickedAt] = useState<number | null>(null);
  const { timeZone } = config.location;
  const earliest = Math.max(startOfDay(state.at, timeZone), simulationStartAt);
  const latest = Math.max(earliest, endOfDay(state.at, timeZone) - STEP_MS);
  const targetAt = Math.max(earliest, Math.min(latest, pickedAt ?? state.at));
  const runAt = (at: number) => {
    setPickedAt(null);
    jumpTo(Math.max(earliest, Math.min(latest, at)));
  };
  const tankUpper = Math.round(state.tank.upperC * 10) / 10;
  const tankLower = Math.round(state.tank.lowerC * 10) / 10;
  const scenarioDescription = descriptions[pickedPreset];
  return (
    <div className="secondary">
      <ScreenTitle title={t('lab')} description={t('labIntro')}>
        <button type="button" className="button secondary__button" onClick={() => navigate('home')}>{t('viewLive')}<ArrowRight size={17} aria-hidden="true" /></button>
      </ScreenTitle>
      <div className="secondary__dashboard">
        <Panel title={t('labClock')} icon={<Timer size={20} />}>
          <div className="secondary__clock">
            <time dateTime={new Date(state.at).toISOString()}>{formatTime(language, timeZone, state.at)}</time>
            <small>{formatDate(language, timeZone, state.at)} · {timeZone}</small>
          </div>
          <div className="secondary__row">
            <button type="button" className="button button--primary secondary__button" onClick={playing ? pause : play} disabled={busy && !playing}>
              {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}{t(playing ? 'pause' : 'play')}
            </button>
            <button type="button" className="button secondary__button" onClick={step} disabled={busy}><FastForward size={17} aria-hidden="true" />{t('step')}</button>
            <button type="button" className="button secondary__button" onClick={() => { setPickedAt(null); restart(); }}><RotateCcw size={17} aria-hidden="true" />{t('restart')}</button>
          </div>
          <div className="secondary__row">
            <Gauge size={17} aria-hidden="true" />
            <Segmented title={t('labSpeed')} value={String(speed) as typeof speeds[number]}
              options={speeds.map((value) => ({ value, label: `${value}×` }))} onChange={(value) => setSpeed(Number(value) as Speed)} />
          </div>
          <label className="secondary__range">
            <span>{t('jumpHour')} · {formatTime(language, timeZone, targetAt)}</span>
            <input type="range" min={earliest} max={latest} step={STEP_MS} value={targetAt} disabled={latest <= earliest || busy}
              aria-valuetext={formatTime(language, timeZone, targetAt)}
              onChange={(event) => setPickedAt(event.target.valueAsNumber)} />
          </label>
          <div className="secondary__row">
            <button type="button" className="button secondary__button" onClick={() => runAt(targetAt)} disabled={targetAt === state.at || busy}>{t('jump')}</button>
            <button type="button" className="button secondary__button" onClick={() => { setPickedAt(null); completeDay(); }} disabled={busy}><ArrowDownToLine size={17} aria-hidden="true" />{t('completeDay')}</button>
          </div>
          <form className="secondary__inline-form" onSubmit={(event) => {
            event.preventDefault();
            const input = new FormData(event.currentTarget).get('hour');
            if (typeof input === 'string' && input) runAt(localTimeOnDay(state.at, timeZone, input));
          }}>
            <label className="secondary__field">
              <span>{localized(language, 'Specific local time', 'Συγκεκριμένη τοπική ώρα')}</span>
              <TimeInput name="hour" key={presetId ?? 'household'} value={formatTime('en', timeZone, state.at)} />
            </label>
            <button type="submit" className="button secondary__button" disabled={busy}>{t('jump')}</button>
          </form>
          {(busy || planning) && <p className="secondary__note" role="status">{t('working')}</p>}
        </Panel>
        <div className="secondary__stack">
          <Panel title={t('labScenario')} description={t('labPresetsHelp')} icon={<FlaskConical size={20} />}>
            {presetId && <span className="secondary__badge">{presetName(language, presetId)}</span>}
            <SelectField title={t('labScenario')} value={pickedPreset} onChange={setPickedPreset}
              options={presetIds.map((value) => ({ value, label: presetName(language, value) }))} />
            {scenarioDescription && <p className="secondary__note">{localized(language, ...scenarioDescription)}</p>}
            <button type="button" className="button button--primary secondary__button" disabled={busy} onClick={() => {
              setPickedAt(null);
              applyPreset(pickedPreset);
            }}>{t('applyPreset')}</button>
            {presetId && <button type="button" className="button secondary__button" disabled={busy} onClick={() => {
              setPickedAt(null);
              clearPreset();
            }}>{localized(language, 'Return to household setup', 'Επιστροφή στις ρυθμίσεις νοικοκυριού')}</button>}
          </Panel>
          <Panel title={t('tank')} icon={<Droplet size={20} />}>
            <dl className="secondary__reading">
              <div><dt>{t('upperTemp')}</dt><dd>{formatNumber(language, tankUpper, 1)}°C</dd></div>
              <div><dt>{t('lowerTemp')}</dt><dd>{formatNumber(language, tankLower, 1)}°C</dd></div>
              <div><dt>{localized(language, 'Usable water', 'Διαθέσιμο ζεστό νερό')}</dt><dd>{formatNumber(language, usableWaterL(config, state.tank), 1)} L</dd></div>
            </dl>
          </Panel>
        </div>
        <Panel title={t('overrides')} description={t('overrideHelp')} icon={<CloudSun size={20} />}>
          <form key={JSON.stringify(weatherOverride)} className="secondary__grid" onSubmit={(event) => {
            event.preventDefault();
            const inputs = new FormData(event.currentTarget);
            const override: WeatherOverride = {};
            for (const { id } of overrideFields) {
              const value = inputs.get(id);
              if (value !== null && value !== '') override[id] = Number(value);
            }
            setWeatherOverride(Object.keys(override).length ? override : null);
          }}>
            {overrideFields.map(({ id, title, min, max, step }) => (
              <label className="secondary__field" key={id}><span>{t(title)}{id === 'temperatureC' ? ' (°C)' : id === 'tiltedWm2' ? ' (W/m²)' : ''}</span>
                <input type="number" name={id} min={min} max={max} step={step} defaultValue={weatherOverride?.[id]} placeholder="—" />
              </label>
            ))}
            <div className="secondary__row secondary__full">
              <button type="submit" className="button secondary__button">{t('applyWeather')}</button>
              {weatherOverride && <button type="button" className="button secondary__button" onClick={() => setWeatherOverride(null)}>{t('clearWeather')}</button>}
            </div>
          </form>
        </Panel>
        <div className="secondary__stack">
          <Panel title={t('applyTank')} icon={<Thermometer size={20} />}>
            <form key={playing ? 'playing' : `${tankUpper}/${tankLower}`} className="secondary__grid" onSubmit={(event) => {
              event.preventDefault();
              const inputs = new FormData(event.currentTarget);
              setTank(Number(inputs.get('upper')), Number(inputs.get('lower')));
            }}>
              <label className="secondary__field"><span>{t('upperTemp')}</span>
                <input type="number" name="upper" min={0} max={config.tank.maxC} step={.1} defaultValue={tankUpper} required />
              </label>
              <label className="secondary__field"><span>{t('lowerTemp')}</span>
                <input type="number" name="lower" min={0} max={config.tank.maxC} step={.1} defaultValue={tankLower} required />
              </label>
              <button type="submit" className="button secondary__button secondary__full">{t('applyTank')}</button>
            </form>
          </Panel>
          <Panel title={t('unexpectedDraw')} icon={<Droplet size={20} />}>
            <DrawControl language={language} onDraw={addDraw} pendingDrawL={pendingDrawL} disabled={busy} />
          </Panel>
        </div>
      </div>
      {presetId && !planning && <WeatherPlanScenarios language={language} projections={props.plan.projections}
        bufferedDemand={config.preference === 'availability'} />}
    </div>
  );
}

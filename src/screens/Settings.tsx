import { CloudSun, Droplets, Globe2, MapPin, Search, Settings2, SlidersHorizontal, Sun, Thermometer, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Language, ShellProps } from '../app/types';
import type { Config, HouseholdConfig, LocationConfig, Preference, TariffConfig } from '../core/types';
import { DEFAULT_WEATHER_WEIGHTS, OPEN_METEO_URL, searchLocations, WEATHER_MODEL_NAMES, type LocationSuggestion } from '../weather';
import { AddButton, DayPicker, LabLink, NumberField, Panel, RemoveButton, ScreenTitle, SelectField, TimeField, Toggle } from './secondaryUI';
import { dateKey, label, localized, shiftDate, startOfDate, type SecondaryKey } from './secondaryText';
import { HardwarePicker } from '../components/HardwarePicker';
import { HardwareEvidence } from '../components/HardwareEvidence';
import { CalibrationPanel } from '../components/CalibrationPanel';
import { LocalControllerStatus } from '../components/LocalControllerStatus';
import { BoxHeatingPlan } from '../components/BoxHeatingPlan';
import { TariffData } from '../components/TariffData';
import { applyHardwareProfile } from '../hardware';
import type { HardwareProfile } from '../hardware/types';
import './secondary.css';

const days = [0, 1, 2, 3, 4, 5, 6];
export type SetupSectionId = 'location' | 'tank' | 'solar' | 'heatPump' | 'resistance' | 'household' | 'tariff' | 'preference';

interface SetupProps {
  section: SetupSectionId;
  config: Config;
  setConfig: (config: Config) => void;
  language: Language;
  live?: boolean;
}

function LocationFields({ language, location, onChange }: { language: Language; location: LocationConfig; onChange: (location: LocationConfig) => void }) {
  const t = (key: SecondaryKey) => label(language, key);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<LocationSuggestion[] | null>(null);
  const [error, setError] = useState<SecondaryKey | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const find = async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setSearching(true);
    setResults(null);
    setError(null);
    try {
      const suggestions = await searchLocations(query.trim(), language, request.signal);
      if (!request.signal.aborted) setResults(suggestions);
    } catch {
      if (!request.signal.aborted) setError('locationError');
    } finally {
      if (!request.signal.aborted) setSearching(false);
    }
  };

  const geolocate = () => {
    setError(null);
    if (!navigator.geolocation) {
      setError('geolocationError');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setResults(null);
        onChange({
          name: t('currentLocation'),
          latitude: coords.latitude,
          longitude: coords.longitude,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || location.timeZone,
        });
      },
      () => setError('geolocationError'),
      { timeout: 10_000, maximumAge: 60_000 },
    );
  };

  return (
    <div className="secondary__stack">
      <div className="secondary__row"><MapPin size={17} aria-hidden="true" /><strong>{location.name}</strong><span className="secondary__note">{location.timeZone}</span></div>
      <form className="secondary__inline-form" onSubmit={(event) => { event.preventDefault(); void find(); }}>
        <label className="secondary__field">
          <span>{t('locationSearch')}</span>
          <input type="search" value={query} minLength={2} placeholder={t('locationPlaceholder')} required onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button type="submit" className="button secondary__button" disabled={searching || query.trim().length < 2}><Search size={16} aria-hidden="true" />{t(searching ? 'searching' : 'search')}</button>
      </form>
      {results?.length === 0 && <p className="secondary__note" role="status">{t('noPlaces')}</p>}
      {results && results.length > 0 && (
        <ul className="secondary__places" aria-label={t('locationSearch')}>
          {results.map(({ name, latitude, longitude, timeZone, country, adminArea }) => (
            <li key={`${name}-${latitude}-${longitude}`}>
              <button type="button" onClick={() => {
                setResults(null);
                setQuery('');
                onChange({ name, latitude, longitude, timeZone });
              }}>
                {name}<small>{[adminArea, country].filter(Boolean).join(', ') || timeZone}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="secondary__row">
        <button type="button" className="button secondary__button" onClick={geolocate}><MapPin size={16} aria-hidden="true" />{t('geolocation')}</button>
      </div>
      {error && <p className="secondary__error" role="alert">{t(error)}</p>}
      <details className="secondary__disclosure">
        <summary>{t('locationManual')}</summary>
        <form key={JSON.stringify(location)} className="secondary__disclosure-content secondary__grid" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const timeZone = String(form.get('timeZone')).trim();
          try {
            new Intl.DateTimeFormat('en', { timeZone });
          } catch {
            setError('timeZoneError');
            return;
          }
          const name = String(form.get('name')).trim();
          if (!name) return;
          setError(null);
          onChange({ name, latitude: Number(form.get('latitude')), longitude: Number(form.get('longitude')), timeZone });
        }}>
          <label className="secondary__field secondary__full"><span>{t('locationName')}</span><input name="name" required maxLength={70} defaultValue={location.name} /></label>
          <label className="secondary__field"><span>{t('latitude')}</span><input name="latitude" type="number" step="any" min={-90} max={90} required defaultValue={location.latitude} /></label>
          <label className="secondary__field"><span>{t('longitude')}</span><input name="longitude" type="number" step="any" min={-180} max={180} required defaultValue={location.longitude} /></label>
          <label className="secondary__field secondary__full"><span>{t('timeZone')}</span><input name="timeZone" required defaultValue={location.timeZone} /></label>
          <button type="submit" className="button secondary__button secondary__full">{t('manualApply')}</button>
        </form>
      </details>
    </div>
  );
}

export function HouseholdFields({ language, household, timeZone, onChange }: {
  language: Language; household: HouseholdConfig; timeZone: string; onChange: (household: HouseholdConfig) => void;
}) {
  const t = (key: SecondaryKey) => label(language, key);
  const set = (patch: Partial<HouseholdConfig>) => onChange({ ...household, ...patch });
  const expiryDate = (until: number | null) => until ? dateKey(timeZone, until - 1) : '';
  const expiryAt = (value: string) => value ? startOfDate(timeZone, shiftDate(value, 1)) : null;
  return (
    <div className="secondary__stack">
      <div className="secondary__grid">
        <NumberField title={t('people')} value={household.people} onChange={(people) => set({ people })} min={0} max={25} />
        <NumberField title={t('showers')} value={household.showersPerPerson} onChange={(showersPerPerson) => set({ showersPerPerson })} max={6} step={.25} />
        <NumberField title={t('showerMinutes')} value={household.showerMinutes} onChange={(showerMinutes) => set({ showerMinutes })} min={1} max={30} />
        <NumberField title={t('showerFlow')} value={household.flowLPerMinute} onChange={(flowLPerMinute) => set({ flowLPerMinute })} min={1} max={25} step={.5} />
        <NumberField title={t('showerTemperature')} value={household.showerC} onChange={(showerC) => set({ showerC })} min={25} max={60} step={.5} />
        <NumberField title={t('guests')} value={household.guests} onChange={(guests) => set({ guests })} max={25} />
        {household.guests > 0 && (
          <label className="secondary__field secondary__full">
            <span>{localized(language, 'Guests stay through (optional)', 'Επισκέπτες έως και (προαιρετικό)')}</span>
            <input type="date" value={expiryDate(household.guestsUntil)} onChange={(event) => set({ guestsUntil: expiryAt(event.target.value) })} />
          </label>
        )}
        <SelectField title={t('occupancy')} value={household.mode} onChange={(mode) => set({ mode })}
          options={[{ value: 'home', label: t('normal') }, { value: 'away', label: t('away') }, { value: 'holiday', label: t('holiday') }]} />
        {household.mode !== 'home' && (
          <label className="secondary__field">
            <span>{localized(language, 'Away through (optional)', 'Απουσία έως και (προαιρετικό)')}</span>
            <input type="date" value={expiryDate(household.awayUntil)} onChange={(event) => set({ awayUntil: expiryAt(event.target.value) })} />
          </label>
        )}
      </div>
      {household.mode !== 'home' && <p className="secondary__note">{t('awayHelp')}</p>}
    </div>
  );
}

function TariffFields({ language, tariff, onChange }: { language: Language; tariff: TariffConfig; onChange: (tariff: TariffConfig) => void }) {
  const t = (key: SecondaryKey) => label(language, key);
  return (
    <div className="secondary__stack">
      {tariff.bands.map((band, index) => {
        const update = (patch: Partial<typeof band>) => onChange({ ...tariff, bands: tariff.bands.map((value) => value.id === band.id ? { ...value, ...patch } : value) });
        return (
          <div className="secondary__window" key={band.id}>
            <div className="secondary__window-head">
              <strong>{localized(language, `Tariff period ${index + 1}`, `Περίοδος χρέωσης ${index + 1}`)}</strong>
              <RemoveButton title={t('removeTariff')} onClick={() => onChange({ ...tariff, bands: tariff.bands.filter(({ id }) => id !== band.id) })} />
            </div>
            <DayPicker language={language} days={band.days} onChange={(days) => update({ days })} />
            <div className="secondary__grid">
              <TimeField language={language} title={t('from')} value={band.start} onChange={(start) => update({ start })} />
              <TimeField language={language} title={t('to')} value={band.end} onChange={(end) => update({ end })} midnightAllowed />
            </div>
            <NumberField title={t('periodRate')} value={band.rateEURPerKWh} min={0} max={20} step={.01} onChange={(rateEURPerKWh) => update({ rateEURPerKWh })} />
          </div>
        );
      })}
      <div>
        <AddButton title={t('addTariff')} onClick={() => onChange({
          ...tariff, bands: [...tariff.bands, { id: crypto.randomUUID(), days, start: '23:00', end: '07:00', rateEURPerKWh: tariff.baseEURPerKWh }],
        })} />
      </div>
    </div>
  );
}

type FieldDetails<T> = [key: keyof T, title: SecondaryKey, min: number, max: number, step?: number];

function NumericFields<T>({ values, fields, onChange, language }: {
  values: T; fields: FieldDetails<T>[]; onChange: (value: T) => void; language: Language;
}) {
  return (
    <div className="secondary__grid">
      {fields.map(([key, title, min, max, step]) => (
        <NumberField key={String(key)} title={label(language, title)} value={Number(values[key])} min={min} max={max} step={step}
          onChange={(value) => onChange({ ...values, [key]: value })} />
      ))}
    </div>
  );
}

export function SetupSection({ section, config, setConfig, language, live }: SetupProps) {
  const t = (key: SecondaryKey) => label(language, key);
  const enable = live ? localized(language, 'Include in the box plan', 'Συμμετοχή στο πλάνο του box') : t('virtualEnable');
  const set = <K extends SetupSectionId>(key: K, value: Config[K]) => setConfig({ ...config, [key]: value });
  switch (section) {
    case 'location':
      return <LocationFields language={language} location={config.location} onChange={(location) => set('location', location)} />;
    case 'tank':
      return <NumericFields language={language} values={config.tank} onChange={(tank) => set('tank', tank)} fields={[
        ['capacityL', 'capacity', 25, 1000], ['maxC', 'maxTank', Math.max(35, config.tank.inletC + 1), 95],
        ['inletC', 'inlet', 0, Math.min(35, config.tank.maxC - 1), .5], ['insulationWK', 'insulation', 0, 30, .1],
        ['upperFraction', 'upperFraction', .1, .9, .05], ['mixingWK', 'mixing', 0, 50, .1],
        ['roomC', 'roomTemperature', 0, 50, .5],
      ]} />;
    case 'solar':
      return (
        <div className="secondary__stack">
          <Toggle title={enable} checked={config.solar.enabled} onChange={(enabled) => set('solar', { ...config.solar, enabled })} />
          <SelectField title={t('collectorType')} value={config.solar.type} options={[
            { value: 'flatPlate', label: t('flatPlate') }, { value: 'evacuatedTube', label: t('evacuatedTube') },
          ]} onChange={(type) => set('solar', {
            ...config.solar, type,
            ...(type === 'flatPlate' ? { eta0: .76, a1: 3.8, a2: .012 } : { eta0: .69, a1: 1.5, a2: .008 }),
          })} />
          <NumericFields language={language} values={config.solar} onChange={(solar) => set('solar', solar)} fields={[
            ['areaM2', 'collectorArea', 0, 30, .1], ['tiltDeg', 'collectorTilt', 0, 90], ['azimuthDeg', 'collectorAzimuth', 0, 360],
            ['eta0', 'optical', 0, 1, .01], ['a1', 'lossA', 0, 15, .1], ['a2', 'lossB', 0, 1, .001], ['shading', 'shading', 0, 1, .05],
          ]} />
          <p className="secondary__note">{t('azimuthHelp')}</p>
        </div>
      );
    case 'heatPump':
      return (
        <div className="secondary__stack">
          <Toggle title={enable} checked={config.heatPump.enabled} onChange={(enabled) => set('heatPump', { ...config.heatPump, enabled })} />
          <NumericFields language={language} values={config.heatPump} onChange={(heatPump) => set('heatPump', heatPump)} fields={[
            ['nominalInputKW', 'heatPumpInput', .1, 20, .1], ['nominalOutputKW', 'heatPumpOutput', .1, 30, .1],
            ['maxOutputKW', 'heatPumpCapacity', .1, 30, .1], ['minOutdoorC', 'heatPumpMinAmbient', -60, config.heatPump.maxOutdoorC - 1],
            ['maxOutdoorC', 'heatPumpMaxAmbient', config.heatPump.minOutdoorC + 1, 70], ['maxWaterC', 'heatPumpDelivery', 20, 85],
            ['minOnMinutes', 'minOn', 0, 180, 15], ['minOffMinutes', 'minOff', 0, 180, 15],
            ['startupFactor', 'startUp', .01, 1, .01], ['defrostFactor', 'defrost', .01, 1, .01],
          ]} />
          <details className="secondary__disclosure">
            <summary>{t('copCurve')}</summary>
            <div className="secondary__disclosure-content secondary__stack">
              <p className="secondary__note">{t('copNote')}</p>
              {config.heatPump.copCurve.map((point, index, curve) => {
                const update = (patch: Partial<typeof point>) => set('heatPump', { ...config.heatPump, copCurve: curve.map((value, i) => i === index ? { ...value, ...patch } : value) });
                return (
                  <div key={index} className="secondary__grid">
                    <NumberField title={t('temperatureLift')} value={point.liftC} min={index === 0 ? -10 : curve[index - 1].liftC + 1}
                      max={index === curve.length - 1 ? 120 : curve[index + 1].liftC - 1} onChange={(liftC) => update({ liftC })} />
                    <NumberField title={t('cop')} value={point.cop} min={1} max={12} step={.1} onChange={(cop) => update({ cop })} />
                  </div>
                );
              })}
            </div>
          </details>
        </div>
      );
    case 'resistance':
      return (
        <div className="secondary__stack">
          <Toggle title={enable} checked={config.resistance.enabled} onChange={(enabled) => set('resistance', { ...config.resistance, enabled })} />
          <NumberField title={t('power')} value={config.resistance.powerKW} min={.1} max={30} step={.1}
            onChange={(powerKW) => set('resistance', { ...config.resistance, powerKW })} />
        </div>
      );
    case 'household':
      return <HouseholdFields language={language} household={config.household} timeZone={config.location.timeZone} onChange={(household) => set('household', household)} />;
    case 'tariff':
      return <TariffFields language={language} tariff={config.tariff} onChange={(tariff) => set('tariff', tariff)} />;
    case 'preference': {
      const options: { value: Preference; label: string }[] = [
        { value: 'balanced', label: t('balanced') }, { value: 'efficiency', label: t('energyEfficiency') },
        { value: 'cost', label: t('lowestCost') }, { value: 'availability', label: t('maximumAvailability') },
      ];
      return <SelectField title={t('preference')} value={config.preference} onChange={(preference) => set('preference', preference)} options={options} />;
    }
  }
}

export default function Settings(props: ShellProps) {
  const { language, theme, transparency, contrast, setPreferences, config, setConfig, navigate, installAvailable, install } = props;
  const t = (key: SecondaryKey) => label(language, key);
  const tr = (en: string, el: string) => localized(language, en, el);
  const setTariff = (tariff: TariffConfig) => setConfig({ ...config, tariff });
  const setProfile = (profile: HardwareProfile) => setConfig({ ...config, heatPump: applyHardwareProfile(config.heatPump, profile) });
  const conventional = config.conventional ?? { mode: 'timer', leadMinutes: 90, hysteresisC: 2 };
  const panels = [
    { section: 'location', title: 'location', icon: <Globe2 size={20} /> },
    { section: 'preference', title: 'preference', icon: <SlidersHorizontal size={20} /> },
    { section: 'tank', title: 'tank', icon: <Droplets size={20} /> },
    { section: 'solar', title: 'solar', icon: <Sun size={20} /> },
    { section: 'heatPump', title: 'heatPump', icon: <Thermometer size={20} /> },
    { section: 'resistance', title: 'resistance', icon: <Zap size={20} /> },
  ] as const;
  return (
    <div className="secondary">
      <ScreenTitle title={t('settings')} />
      <div className="secondary__dashboard">
        <LocalControllerStatus language={language} reading={props.controllerReading} />
        {props.canShareSetup && <BoxHeatingPlan language={language} timeZone={config.location.timeZone} learningSettings />}
        {(props.canShareSetup || props.canResetSetup) && (
          <Panel title={tr('Household setup', 'Ρύθμιση νοικοκυριού')} icon={<Settings2 size={20} />}>
            {props.canShareSetup && <p className="secondary__note">{tr(
              'The box stores the household setup and loads it on each device signed in as admin.',
              'Το box αποθηκεύει τη ρύθμιση του νοικοκυριού και τη φορτώνει σε κάθε συσκευή που συνδέεται ως admin.',
            )}</p>}
            <div className="secondary__row">
              {props.canShareSetup && props.canSaveSharedSetup && <button type="button" className="button secondary__button"
                disabled={props.sharedSetupStatus === 'saving' || props.sharedSetupStatus === 'conflict'} onClick={props.saveSharedSetup}>
                {tr('Save setup for admin', 'Αποθήκευση setup για admin')}
              </button>}
              {(props.canResetSetup || props.sharedSetupStatus === 'conflict') && <button type="button" className="button secondary__button"
                disabled={props.sharedSetupStatus === 'saving'} onClick={props.resetSetup}>
                {props.sharedSetupStatus === 'conflict' ? tr('Load current setup', 'Φόρτωση τρέχοντος setup') : tr('Reset demo / setup', 'Επαναφορά δοκιμής / setup')}
              </button>}
            </div>
            {props.sharedSetupStatus === 'saving' && <p className="secondary__note" role="status">{tr('Connecting to the box…', 'Σύνδεση με το box…')}</p>}
            {props.sharedSetupStatus === 'saved' && <p className="secondary__note" role="status">{tr('Setup saved to the box.', 'Το setup αποθηκεύτηκε στο box.')}</p>}
            {props.sharedSetupStatus === 'failed' && <p className="secondary__error" role="alert">{tr('Could not update the setup. Try again.', 'Η ενημέρωση του setup απέτυχε. Δοκιμάστε ξανά.')}</p>}
            {props.sharedSetupStatus === 'conflict' && <p className="secondary__error" role="alert">{tr('Another device saved a newer setup. Load it to continue.', 'Μια άλλη συσκευή αποθήκευσε νεότερο setup. Φορτώστε το για να συνεχίσετε.')}</p>}
          </Panel>
        )}
        <Panel title={tr('Equipment', 'Εξοπλισμός')} icon={<Thermometer size={20} />}>
          <NumberField title={tr('Tank capacity (L)', 'Χωρητικότητα δοχείου (L)')} value={config.tank.capacityL} min={30} max={3000}
            onChange={(capacityL) => setConfig({ ...config, tank: { ...config.tank, capacityL } })} />
          <HardwarePicker language={language} equipment={config.heatPump} onSelect={setProfile}
            onPending={(modelReference) => setConfig({
              ...config, heatPump: { ...config.heatPump, enabled: false, profile: undefined, modelReference, calibration: undefined },
            })} />
          {config.heatPump.profile && <HardwareEvidence profile={config.heatPump.profile} language={language} onUpdate={setProfile} />}
          {!config.heatPump.profile && !config.heatPump.modelReference && <p className="secondary__note">{tr('The simulation uses the existing illustrative profile.', 'Η προσομοίωση χρησιμοποιεί το υπάρχον ενδεικτικό προφίλ.')}</p>}
        </Panel>
        <Panel title={t('appearance')} icon={<Settings2 size={20} />}>
          <div className="secondary__grid">
            <SelectField title={t('language')} value={language} options={[{ value: 'el', label: 'Ελληνικά' }, { value: 'en', label: 'English' }]}
              onChange={(language) => setPreferences({ language })} />
            <SelectField title={t('theme')} value={theme} options={(['system', 'light', 'dark'] as const).map((value) => ({ value, label: t(value) }))}
              onChange={(theme) => setPreferences({ theme })} />
          </div>
          <Toggle title={t('transparency')} checked={transparency} onChange={(transparency) => setPreferences({ transparency })} />
          <Toggle title={t('contrast')} checked={contrast} onChange={(contrast) => setPreferences({ contrast })} />
          {installAvailable && <button className="button secondary__button" type="button" onClick={install}>{localized(language, 'Install HelioPilot', 'Εγκατάσταση HelioPilot')}</button>}
        </Panel>
        <Panel title={t('tariff')} icon={<Zap size={20} />}>
          <NumberField title={t('baseRate')} value={config.tariff.baseEURPerKWh} min={0} max={20} step={.01}
            onChange={(baseEURPerKWh) => setTariff({ ...config.tariff, baseEURPerKWh, baseSource: 'user-entered' })} />
          {config.tariff.baseSource !== 'user-entered' && config.tariff.baseEURPerKWh === .25 && <p className="secondary__note">
            {tr('The default rate is illustrative. Enter the variable price from your bill when available.', 'Η προεπιλεγμένη τιμή είναι ενδεικτική. Εισαγάγετε τη μεταβλητή χρέωση του λογαριασμού σας όταν είναι διαθέσιμη.')}
          </p>}
          <details className="secondary__disclosure">
            <summary>{tr('Time-of-use and dynamic prices', 'Χρονικές και δυναμικές χρεώσεις')}</summary>
            <div className="secondary__disclosure-content secondary__stack">
              <TariffFields language={language} tariff={config.tariff} onChange={setTariff} />
              <TariffData language={language} tariff={config.tariff} onChange={setTariff} at={props.state.at} />
            </div>
          </details>
        </Panel>
        <Panel title={t('location')} icon={<MapPin size={20} />}>
          <SetupSection section="location" language={language} config={config} setConfig={setConfig} />
        </Panel>
      </div>
      <details className="secondary__disclosure settings-advanced">
        <summary>{tr('Advanced settings', 'Προχωρημένες ρυθμίσεις')}</summary>
        <div className="secondary__disclosure-content secondary__dashboard">
          {panels.filter(({ section }) => section !== 'location').map(({ section, title, icon }) => (
            <Panel key={section} title={t(title)} icon={icon}>
              <SetupSection section={section} language={language} config={config} setConfig={setConfig} live={props.liveHousehold} />
            </Panel>
          ))}
          <Panel title={tr('Conventional comparison', 'Συμβατική σύγκριση')} icon={<SlidersHorizontal size={20} />}>
            <SelectField title={tr('Conventional controller', 'Συμβατικός ελεγκτής')} value={conventional.mode}
              options={[{ value: 'thermostat', label: tr('Thermostat', 'Θερμοστάτης') }, { value: 'timer', label: tr('Fixed timer', 'Χρονοδιακόπτης') }]}
              onChange={(mode) => setConfig({ ...config, conventional: { ...conventional, mode } })} />
            <NumberField title={tr('Lead time (min)', 'Χρόνος προθέρμανσης (λεπτά)')} value={conventional.leadMinutes} min={0} max={360}
              onChange={(leadMinutes) => setConfig({ ...config, conventional: { ...conventional, leadMinutes } })} />
            <NumberField title={tr('Thermostat hysteresis (°C)', 'Υστέρηση θερμοστάτη (°C)')} value={conventional.hysteresisC} min={1} max={5}
              onChange={(hysteresisC) => setConfig({ ...config, conventional: { ...conventional, hysteresisC } })} />
          </Panel>
          <CalibrationPanel {...props} />
          <Panel title={t('weather')} icon={<CloudSun size={20} />} description={t('modelWeightsNote')}>
            <div className="secondary__grid">
              {Object.entries(DEFAULT_WEATHER_WEIGHTS).map(([id, weight]) => (
                <NumberField key={id} title={WEATHER_MODEL_NAMES[id] ?? id} value={config.weatherWeights[id] ?? weight} min={0} max={1} step={.05}
                  onChange={(value) => setConfig({ ...config, weatherWeights: { ...config.weatherWeights, [id]: value } })} />
              ))}
            </div>
            <p className="secondary__note"><a href={OPEN_METEO_URL} target="_blank" rel="noreferrer">{t('attribution')}</a></p>
          </Panel>
        </div>
      </details>
      <LabLink language={language} onClick={() => navigate('lab')} />
      {!props.liveHousehold && <p className="secondary__note">{t('virtualOnly')}</p>}
    </div>
  );
}

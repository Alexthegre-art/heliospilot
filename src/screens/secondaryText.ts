import type { Language } from '../app/types';
import { dayKey } from '../core/time';

type Translation = readonly [english: string, greek: string];

const text = {
  forecast: ['Forecast', 'Πρόγνωση'],
  forecastIntro: ['See how weather shapes the hot water plan.', 'Δείτε πώς ο καιρός διαμορφώνει το πλάνο ζεστού νερού.'],
  today: ['Today', 'Σήμερα'],
  tomorrow: ['Tomorrow', 'Αύριο'],
  sevenDays: ['7 days', '7 ημέρες'],
  confidence: ['Forecast confidence', 'Αξιοπιστία πρόγνωσης'],
  high: ['High', 'Υψηλή'],
  moderate: ['Moderate', 'Μέτρια'],
  low: ['Low', 'Χαμηλή'],
  liveWeather: ['Live forecast', 'Ζωντανή πρόγνωση'],
  cachedWeather: ['Cached forecast', 'Αποθηκευμένη πρόγνωση'],
  demoWeather: ['Demo weather', 'Δοκιμαστικός καιρός'],
  updated: ['Updated', 'Ενημέρωση'],
  refresh: ['Refresh forecast', 'Ανανέωση πρόγνωσης'],
  refreshing: ['Refreshing…', 'Ανανέωση…'],
  weatherModels: ['Forecast models', 'Μοντέλα πρόγνωσης'],
  scenarioBand: ['Conservative–optimistic range', 'Απαισιόδοξο–αισιόδοξο εύρος'],
  outdoor: ['Outdoor temperature', 'Εξωτερική θερμοκρασία'],
  irradiance: ['Collector irradiance', 'Ακτινοβολία συλλέκτη'],
  solarThermal: ['Solar thermal', 'Ηλιοθερμία'],
  cop: ['Heat pump COP', 'COP αντλίας θερμότητας'],
  tankTemperature: ['Tank temperature', 'Θερμοκρασία δοχείου'],
  demand: ['Expected demand', 'Αναμενόμενη ζήτηση'],
  energyPlan: ['Planned activity', 'Προγραμματισμένη λειτουργία'],
  inspectHour: ['Inspect forecast hour', 'Επιλογή ώρας πρόγνωσης'],
  hourlyDetails: ['Hourly details', 'Ανάλυση ώρας'],
  solar: ['Solar collector', 'Ηλιακός συλλέκτης'],
  heatPump: ['Heat pump', 'Αντλία θερμότητας'],
  resistance: ['Electric resistance', 'Ηλεκτρική αντίσταση'],
  active: ['Active', 'Σε λειτουργία'],
  standby: ['Standby', 'Αναμονή'],
  hourEnergy: ['Planned electricity', 'Προβλεπόμενη κατανάλωση'],
  noPlanHour: ['This hour is outside the detailed heating plan.', 'Αυτή η ώρα είναι εκτός του αναλυτικού πλάνου θέρμανσης.'],
  noChart: ['No data for this interval.', 'Δεν υπάρχουν δεδομένα για αυτό το διάστημα.'],
  attribution: ['Weather data by Open-Meteo', 'Δεδομένα καιρού από το Open-Meteo'],
  modelWeightsNote: ['Model weights are illustrative and uncalibrated.', 'Τα βάρη των μοντέλων είναι ενδεικτικά και μη βαθμονομημένα.'],
  schedule: ['Schedule', 'Πρόγραμμα'],
  scheduleIntro: ['Set when your household needs hot water.', 'Ορίστε πότε χρειάζεται ζεστό νερό το νοικοκυριό σας.'],
  household: ['Household', 'Νοικοκυριό'],
  people: ['People', 'Άτομα'],
  showers: ['Showers per person', 'Ντους ανά άτομο'],
  showerMinutes: ['Shower duration (min)', 'Διάρκεια ντους (λεπτά)'],
  showerFlow: ['Shower flow (L/min)', 'Παροχή ντους (L/λεπτό)'],
  showerTemperature: ['Shower temperature (°C)', 'Θερμοκρασία ντους (°C)'],
  guests: ['Extra guests', 'Επιπλέον επισκέπτες'],
  householdWindows: ['Hot water windows', 'Ώρες ζήτησης ζεστού νερού'],
  windowsHelp: ['Choose the days and hours for each recurring window.', 'Επιλέξτε τις ημέρες και ώρες για κάθε επαναλαμβανόμενο διάστημα.'],
  addWindow: ['Add window', 'Προσθήκη διαστήματος'],
  removeWindow: ['Remove window', 'Κατάργηση διαστήματος'],
  from: ['Start', 'Έναρξη'],
  to: ['End', 'Λήξη'],
  normal: ['At home', 'Στο σπίτι'],
  away: ['Away', 'Απουσία'],
  holiday: ['Holiday', 'Διακοπές'],
  occupancy: ['Household mode', 'Λειτουργία νοικοκυριού'],
  awayHelp: ['Recurring demand is paused while away or on holiday.', 'Η επαναλαμβανόμενη ζήτηση παύει κατά την απουσία ή τις διακοπές.'],
  hotNow: ['I need hot water now', 'Χρειάζομαι ζεστό νερό τώρα'],
  hotNowIntro: ['Plan for a shower as soon as possible.', 'Προγραμματίστε ένα ντους το συντομότερο δυνατό.'],
  boostResult: ['Priority heating plan', 'Πλάνο θέρμανσης κατά προτεραιότητα'],
  readyAt: ['Estimated readiness', 'Εκτιμώμενη ετοιμότητα'],
  additionalElectricity: ['Additional electricity', 'Πρόσθετη κατανάλωση'],
  equipmentPlanned: ['Planned heat sources', 'Προβλεπόμενες πηγές θέρμανσης'],
  shortfall: ['Predicted shortfall', 'Προβλεπόμενη έλλειψη'],
  noExtraHeat: ['Stored hot water', 'Αποθηκευμένο ζεστό νερό'],
  unexpectedDraw: ['Unexpected water draw', 'Έκτακτη κατανάλωση νερού'],
  unexpectedDrawIntro: ['Record an extra draw in the current simulation.', 'Καταγράψτε μια επιπλέον κατανάλωση στην τρέχουσα προσομοίωση.'],
  applyDraw: ['Simulate draw', 'Προσομοίωση κατανάλωσης'],
  drawAmount: ['Amount (L)', 'Ποσότητα (L)'],
  insights: ['Insights', 'Ανάλυση'],
  insightsIntro: ['Understand how your simulated household heats water.', 'Δείτε πώς θερμαίνει νερό το νοικοκυριό στην προσομοίωση.'],
  day: ['Day', 'Ημέρα'],
  week: ['Week', 'Εβδομάδα'],
  month: ['Month', 'Μήνας'],
  electricity: ['Electricity', 'Κατανάλωση ρεύματος'],
  solarContribution: ['Solar contribution', 'Ηλιακή συνεισφορά'],
  hotWaterAvailability: ['Hot water availability', 'Διαθεσιμότητα ζεστού νερού'],
  deliveredThermal: ['Thermal input', 'Παρεχόμενη θερμότητα'],
  deliveredWater: ['Hot water delivered', 'Παραδοθέν ζεστό νερό'],
  heatPumpThermal: ['Heat pump thermal input', 'Θερμότητα αντλίας'],
  resistanceThermal: ['Resistance thermal input', 'Θερμότητα αντίστασης'],
  effectiveCop: ['Effective COP', 'Πραγματικός COP'],
  totalCost: ['Electricity cost', 'Κόστος ρεύματος'],
  losses: ['Storage losses', 'Θερμικές απώλειες'],
  pumpHours: ['Heat pump operating time', 'Χρόνος λειτουργίας αντλίας'],
  solarHours: ['Solar contribution time', 'Χρόνος ηλιακής συνεισφοράς'],
  resistanceHours: ['Resistance operating time', 'Χρόνος λειτουργίας αντίστασης'],
  noDemand: ['No demand', 'Χωρίς ζήτηση'],
  demandMet: ['of demand met', 'της ζήτησης καλύφθηκε'],
  noHistory: ['Run the simulation to build your electricity history.', 'Εκτελέστε την προσομοίωση για να δημιουργήσετε ιστορικό κατανάλωσης.'],
  consumptionHistory: ['Electricity history', 'Ιστορικό κατανάλωσης'],
  compare: ['Strategy comparison', 'Σύγκριση στρατηγικών'],
  compareIntro: ['Replay the same weather, demand and starting tank state with six control strategies.', 'Επαναλάβετε τον ίδιο καιρό, ζήτηση και κατάσταση δοχείου με έξι στρατηγικές ελέγχου.'],
  runComparison: ['Run comparison', 'Εκτέλεση σύγκρισης'],
  reRunComparison: ['Recalculate comparison', 'Επανάληψη σύγκρισης'],
  comparing: ['Comparing…', 'Σύγκριση…'],
  comparisonError: ['The comparison could not be calculated.', 'Η σύγκριση δεν ήταν δυνατό να υπολογιστεί.'],
  compareBaseline: ['Baseline strategy', 'Στρατηγική αναφοράς'],
  simulatedSavings: ['Simulated electricity savings', 'Εξοικονόμηση ρεύματος σε προσομοίωση'],
  unequalService: ['Savings are unavailable because delivered hot water differs.', 'Η εξοικονόμηση δεν υπολογίζεται επειδή διαφέρει το παραδοθέν ζεστό νερό.'],
  zeroBaseline: ['The baseline used 0 kWh. Percentage savings are unavailable.', 'Η στρατηγική αναφοράς κατανάλωσε 0 kWh. Δεν υπολογίζεται ποσοστό εξοικονόμησης.'],
  solarLift: ['Solar contribution to electricity savings', 'Συνεισφορά ήλιου στην εξοικονόμηση ρεύματος'],
  predictiveLift: ['Predictive control contribution', 'Συνεισφορά προγνωστικού ελέγχου'],
  equipment: ['Equipment', 'Εξοπλισμός'],
  noSolar: ['Without solar', 'Χωρίς ηλιακό συλλέκτη'],
  withSolar: ['With solar', 'Με ηλιακό συλλέκτη'],
  lab: ['Simulation Lab', 'Εργαστήριο προσομοίωσης'],
  labIntro: ['Replay a day and see how the planner responds.', 'Επαναλάβετε μια ημέρα και δείτε πώς αντιδρά το πλάνο.'],
  labOpen: ['Open Simulation Lab', 'Άνοιγμα εργαστηρίου'],
  labTeaser: ['Explore weather, demand and equipment scenarios.', 'Δοκιμάστε σενάρια καιρού, ζήτησης και εξοπλισμού.'],
  labScenario: ['Scenario', 'Σενάριο'],
  labPresetsHelp: ['Presets are applied to the simulation. Fine-tune the conditions below.', 'Τα σενάρια εφαρμόζονται στην προσομοίωση. Ρυθμίστε τις συνθήκες παρακάτω.'],
  applyPreset: ['Load scenario', 'Φόρτωση σεναρίου'],
  play: ['Play', 'Έναρξη'],
  pause: ['Pause', 'Παύση'],
  step: ['Advance 15 min', 'Πρόοδος 15 λεπτών'],
  restart: ['Restart', 'Επανεκκίνηση'],
  completeDay: ['Complete day', 'Ολοκλήρωση ημέρας'],
  labSpeed: ['Speed', 'Ταχύτητα'],
  labClock: ['Simulation clock', 'Χρόνος προσομοίωσης'],
  jump: ['Jump to time', 'Μετάβαση στην ώρα'],
  jumpHour: ['Simulation hour', 'Ώρα προσομοίωσης'],
  overrides: ['Manual overrides', 'Χειροκίνητες ρυθμίσεις'],
  applyWeather: ['Apply weather', 'Εφαρμογή καιρού'],
  clearWeather: ['Clear override', 'Επαναφορά καιρού'],
  cloudCover: ['Cloud cover (%)', 'Νεφοκάλυψη (%)'],
  overrideHelp: ['Leave any field blank to keep its forecast value.', 'Αφήστε κενό πεδίο για να διατηρήσετε την τιμή πρόγνωσης.'],
  upperTemp: ['Upper layer (°C)', 'Άνω στρώμα (°C)'],
  lowerTemp: ['Lower layer (°C)', 'Κάτω στρώμα (°C)'],
  applyTank: ['Set tank temperature', 'Ρύθμιση θερμοκρασίας δοχείου'],
  ready: ['Ready', 'Έτοιμο'],
  working: ['Calculating…', 'Υπολογισμός…'],
  viewLive: ['View energy flow', 'Προβολή ροής ενέργειας'],
  settings: ['Settings', 'Ρυθμίσεις'],
  settingsIntro: ['Configure your virtual energy system and preferences.', 'Ρυθμίστε το εικονικό ενεργειακό σύστημα και τις προτιμήσεις σας.'],
  appearance: ['Appearance & accessibility', 'Εμφάνιση και προσβασιμότητα'],
  language: ['Language', 'Γλώσσα'],
  theme: ['Theme', 'Θέμα'],
  system: ['System', 'Συστήματος'],
  light: ['Light', 'Φωτεινό'],
  dark: ['Dark', 'Σκούρο'],
  transparency: ['Reduce transparency', 'Μείωση διαφάνειας'],
  contrast: ['Increase contrast', 'Αύξηση αντίθεσης'],
  location: ['Location', 'Τοποθεσία'],
  locationSearch: ['Search city', 'Αναζήτηση πόλης'],
  locationPlaceholder: ['e.g. Athens', 'π.χ. Αθήνα'],
  locationManual: ['Manual coordinates', 'Χειροκίνητες συντεταγμένες'],
  locationName: ['Location name', 'Όνομα τοποθεσίας'],
  latitude: ['Latitude', 'Γεωγραφικό πλάτος'],
  longitude: ['Longitude', 'Γεωγραφικό μήκος'],
  timeZone: ['Time zone', 'Ζώνη ώρας'],
  timeZoneError: ['Enter a valid IANA time zone, such as Europe/Athens.', 'Εισαγάγετε έγκυρη ζώνη ώρας IANA, όπως Europe/Athens.'],
  manualApply: ['Apply location', 'Εφαρμογή τοποθεσίας'],
  geolocation: ['Use current location', 'Χρήση τρέχουσας τοποθεσίας'],
  currentLocation: ['Current location', 'Τρέχουσα τοποθεσία'],
  geolocationError: ['Current location is unavailable. You can enter coordinates manually.', 'Η τρέχουσα τοποθεσία δεν είναι διαθέσιμη. Μπορείτε να εισαγάγετε συντεταγμένες.'],
  search: ['Search', 'Αναζήτηση'],
  searching: ['Searching…', 'Αναζήτηση…'],
  locationError: ['City search is unavailable. Manual coordinates still work.', 'Η αναζήτηση πόλης δεν είναι διαθέσιμη. Μπορείτε να εισαγάγετε συντεταγμένες.'],
  noPlaces: ['No matching locations.', 'Δεν βρέθηκαν τοποθεσίες.'],
  tank: ['Storage tank', 'Δοχείο αποθήκευσης'],
  capacity: ['Capacity (L)', 'Χωρητικότητα (L)'],
  maxTank: ['Maximum temperature (°C)', 'Μέγιστη θερμοκρασία (°C)'],
  inlet: ['Cold inlet (°C)', 'Είσοδος κρύου νερού (°C)'],
  insulation: ['Heat loss coefficient (W/K)', 'Συντελεστής θερμικών απωλειών (W/K)'],
  upperFraction: ['Upper layer fraction', 'Κλάσμα άνω στρώματος'],
  mixing: ['Interlayer transfer (W/K)', 'Μεταφορά μεταξύ στρωμάτων (W/K)'],
  roomTemperature: ['Tank room temperature (°C)', 'Θερμοκρασία χώρου δοχείου (°C)'],
  collectorArea: ['Collector area (m²)', 'Επιφάνεια συλλέκτη (m²)'],
  collectorTilt: ['Tilt (°)', 'Κλίση (°)'],
  collectorAzimuth: ['Azimuth (° from north)', 'Αζιμούθιο (° από βορρά)'],
  azimuthHelp: ['Use 0° for north, 90° for east, 180° for south and 270° for west.', 'Χρησιμοποιήστε 0° για βορρά, 90° για ανατολή, 180° για νότο και 270° για δύση.'],
  collectorType: ['Collector type', 'Τύπος συλλέκτη'],
  flatPlate: ['Flat plate', 'Επίπεδος συλλέκτης'],
  evacuatedTube: ['Evacuated tube', 'Σωλήνες κενού'],
  optical: ['Optical efficiency', 'Οπτική απόδοση'],
  lossA: ['Linear loss a₁ (W/m²K)', 'Γραμμικές απώλειες a₁ (W/m²K)'],
  lossB: ['Quadratic loss a₂ (W/m²K²)', 'Τετραγωνικές απώλειες a₂ (W/m²K²)'],
  shading: ['Unshaded fraction', 'Ποσοστό χωρίς σκίαση'],
  heatPumpInput: ['Nominal electrical power (kW)', 'Ονομαστική ηλεκτρική ισχύς (kW)'],
  heatPumpOutput: ['Nominal thermal power (kW)', 'Ονομαστική θερμική ισχύς (kW)'],
  heatPumpCapacity: ['Maximum thermal power (kW)', 'Μέγιστη θερμική ισχύς (kW)'],
  heatPumpMinAmbient: ['Minimum outdoor temperature (°C)', 'Ελάχιστη εξωτερική θερμοκρασία (°C)'],
  heatPumpMaxAmbient: ['Maximum outdoor temperature (°C)', 'Μέγιστη εξωτερική θερμοκρασία (°C)'],
  heatPumpDelivery: ['Maximum delivery temperature (°C)', 'Μέγιστη θερμοκρασία παράδοσης (°C)'],
  minOn: ['Minimum run time (min)', 'Ελάχιστος χρόνος λειτουργίας (λεπτά)'],
  minOff: ['Minimum off time (min)', 'Ελάχιστος χρόνος παύσης (λεπτά)'],
  defrost: ['Defrost performance factor', 'Συντελεστής απόδοσης απόψυξης'],
  startUp: ['Start-up performance factor', 'Συντελεστής απόδοσης εκκίνησης'],
  efficiency: ['Element efficiency', 'Απόδοση αντίστασης'],
  power: ['Power (kW)', 'Ισχύς (kW)'],
  virtualEnable: ['Enable virtual equipment', 'Ενεργοποίηση εικονικού εξοπλισμού'],
  copNote: ['Illustrative performance curves for a virtual heat pump.', 'Ενδεικτικές καμπύλες απόδοσης για την εικονική αντλία θερμότητας.'],
  copCurve: ['Performance curve', 'Καμπύλη απόδοσης'],
  temperatureLift: ['Temperature lift (°C)', 'Διαφορά θερμοκρασίας (°C)'],
  tariff: ['Electricity pricing', 'Χρέωση ηλεκτρικής ενέργειας'],
  baseRate: ['Default tariff (€/kWh)', 'Βασική χρέωση (€/kWh)'],
  periodRate: ['Rate (€/kWh)', 'Χρέωση (€/kWh)'],
  addTariff: ['Add tariff period', 'Προσθήκη περιόδου χρέωσης'],
  removeTariff: ['Remove tariff period', 'Κατάργηση περιόδου χρέωσης'],
  preference: ['Optimization preference', 'Προτίμηση βελτιστοποίησης'],
  balanced: ['Balanced', 'Ισορροπημένη'],
  lowestCost: ['Lowest electricity cost', 'Χαμηλότερο κόστος ρεύματος'],
  energyEfficiency: ['Maximum energy efficiency', 'Μέγιστη ενεργειακή απόδοση'],
  maximumAvailability: ['Maximum hot water availability', 'Μέγιστη διαθεσιμότητα ζεστού νερού'],
  weather: ['Weather', 'Καιρός'],
  simulation: ['Simulation', 'Προσομοίωση'],
  virtualOnly: ['Device status, temperatures and consumption come from the simulation.', 'Η κατάσταση συσκευών, οι θερμοκρασίες και η κατανάλωση προέρχονται από την προσομοίωση.'],
  empty: ['Unavailable', 'Μη διαθέσιμο'],
  hoursUnit: ['h', 'ώ'],
} satisfies Record<string, Translation>;

export type SecondaryKey = keyof typeof text;

export function label(language: Language, key: SecondaryKey): string {
  return text[key][language === 'el' ? 1 : 0];
}

export function localized(language: Language, english: string, greek: string): string {
  return language === 'el' ? greek : english;
}

export function locale(language: Language): string {
  return language === 'el' ? 'el-GR' : 'en-GB';
}

export function formatNumber(language: Language, value: number, precision = 0): string {
  return Number.isFinite(value)
    ? new Intl.NumberFormat(locale(language), { maximumFractionDigits: precision }).format(value)
    : '—';
}

export function formatMoney(language: Language, value: number): string {
  return new Intl.NumberFormat(locale(language), { style: 'currency', currency: 'EUR' }).format(value);
}

export function formatTime(language: Language, timeZone: string, at: number): string {
  return new Intl.DateTimeFormat(locale(language), {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

export function formatDate(language: Language, timeZone: string, at: number): string {
  return new Intl.DateTimeFormat(locale(language), { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(at);
}

export function dateKey(timeZone: string, at: number): string {
  return dayKey(at, timeZone);
}

export function shiftDate(key: string, days: number): string {
  return new Date(Date.parse(`${key}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function startOfDate(timeZone: string, key: string): number {
  let start = Date.parse(`${key}T00:00:00Z`);
  while (dateKey(timeZone, start) < key) start += 900_000;
  while (dateKey(timeZone, start - 900_000) === key || dateKey(timeZone, start) > key) start -= 900_000;
  return start;
}

export function weekdayLabels(language: Language): { value: number; short: string; long: string }[] {
  return [1, 2, 3, 4, 5, 6, 0].map((value) => {
    const date = Date.UTC(2024, 0, value === 0 ? 7 : value);
    const format = (weekday: 'short' | 'long') =>
      new Intl.DateTimeFormat(locale(language), { weekday, timeZone: 'UTC' }).format(date);
    return { value, short: format('short'), long: format('long') };
  });
}

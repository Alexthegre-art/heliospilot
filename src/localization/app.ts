import type { AlternativeId, PlanReason } from '../core/types'
import type { Language } from '../app/types'

const en = {
  home: 'Home', forecast: 'Forecast', projection: 'Outlook', schedule: 'Schedule', insights: 'Insights', settings: 'Settings', lab: 'Simulation Lab',
  navigation: 'Main navigation', skip: 'Skip to content', loading: 'Preparing the simulation…',
  location: 'Household location', outdoor: 'Outdoor temperature', simulator: 'Simulation mode', simulationBadge: 'Simulation mode',
  overview: 'Energy overview', flow: 'Energy flow', systemReady: 'Hot water ready', systemPlanning: 'Optimizing', systemActive: 'Plan active', systemRisk: 'Demand at risk', systemAway: 'Away',
  simulated: 'Simulated readings', simulationTime: 'Simulation time', simulatorControls: 'Simulation controls',
  play: 'Play simulation', pause: 'Pause simulation', advance: 'Advance 15 minutes', active: 'Active', standby: 'Standby', off: 'Off',
  solar: 'Solar thermal', pump: 'Heat pump', resistance: 'Electric heater', tank: 'Storage tank', shower: 'Hot water', cold: 'Cold inlet',
  upper: 'Upper layer', lower: 'Lower layer', tankTemperature: 'Tank temperature', pumpTankReading: 'Heat pump tank sensor', available: 'Usable hot water', showers: 'Available showers',
  electricity: 'Electricity today', solarToday: 'Solar heat today', perShower: 'per shower', estimated: 'Estimated', readiness: 'Hot water readiness',
  readyNow: 'Ready now', readyAt: 'Estimated ready time', noDemand: 'No upcoming demand', noDeadline: 'Shortfall predicted',
  nextAction: 'Next planned action', waiting: 'Standby', at: 'at', why: 'Why this decision?', compare: 'Compare strategies',
  horizon: 'Plan horizon', expectedCost: 'Estimated cost', plannedEnergy: 'Planned electricity', plannedSolar: 'Accepted solar heat', conservativeRisk: 'Shortfall in the conservative forecast',
  shortfall: 'Projected unmet demand', updated: 'Forecast updated', close: 'Close', capacity: 'Capacity', stored: 'Stored heat above inlet', loss: 'Losses in last interval',
  predictedTank: 'Predicted upper temperature', efficiency: 'Collector efficiency', irradiance: 'Collector irradiance', output: 'Thermal output',
  planned: 'Planned operation', todaySolar: 'Remaining solar potential today', power: 'Electrical power', cop: 'Effective COP', supply: 'Hot water supplied',
  unmet: 'Unmet water demand', noPlan: 'No operation planned', delivered: 'Delivered in the last interval', nextDay: 'Next day',
  fresh: 'Live weather', cached: 'Cached weather', demoWeather: 'Demo weather', manualWeather: 'Adjusted weather', now: 'Now',
  welcome: 'Welcome to HelioPilot', headline: 'Hot water at the right time.', welcomeCopy: 'See how solar heat, your heat pump and stored hot water work together to meet your household’s schedule.',
  tryDemo: 'Try demo immediately', startSetup: 'Set up my household', back: 'Back', next: 'Continue', begin: 'Begin simulation',
  setupProgress: 'Setup progress', finishTitle: 'Your household is ready', finishCopy: 'HelioPilot will build your first energy plan from your hot water schedule and local forecast.',
  tankSetup: 'Storage tank', solarSetup: 'Solar thermal collectors', pumpSetup: 'Virtual heat pump', resistanceSetup: 'Electric water heating',
  householdSetup: 'Household and showers', tariffSetup: 'Electricity pricing', preferenceSetup: 'Optimization preference',
  offlineStore: 'Local storage is unavailable. Changes are kept for this session.', error: 'The simulation could not finish this calculation. Try again.',
  weatherConditions: 'Weather at the next heating step', alternative: 'Alternative', result: 'Result', chooseLanguage: 'Switch to Greek',
  elapsed: '15-minute simulation intervals', input: 'Electrical input', forecastLink: 'View forecast', waterLabel: 'available', heatLabel: 'heat',
} as const

const el: Record<keyof typeof en, string> = {
  home: 'Αρχική', forecast: 'Πρόγνωση', projection: 'Προβολή', schedule: 'Πρόγραμμα', insights: 'Αναλύσεις', settings: 'Ρυθμίσεις', lab: 'Εργαστήριο προσομοίωσης',
  navigation: 'Κύρια πλοήγηση', skip: 'Μετάβαση στο περιεχόμενο', loading: 'Προετοιμασία προσομοίωσης…',
  location: 'Τοποθεσία κατοικίας', outdoor: 'Εξωτερική θερμοκρασία', simulator: 'Λειτουργία προσομοίωσης', simulationBadge: 'Προσομοίωση',
  overview: 'Επισκόπηση ενέργειας', flow: 'Ροή ενέργειας', systemReady: 'Ζεστό νερό έτοιμο', systemPlanning: 'Βελτιστοποίηση', systemActive: 'Ενεργό σχέδιο', systemRisk: 'Κίνδυνος έλλειψης', systemAway: 'Απουσία',
  simulated: 'Εικονικές μετρήσεις', simulationTime: 'Ώρα προσομοίωσης', simulatorControls: 'Χειριστήρια προσομοίωσης',
  play: 'Έναρξη προσομοίωσης', pause: 'Παύση προσομοίωσης', advance: 'Προώθηση 15 λεπτών', active: 'Ενεργό', standby: 'Αναμονή', off: 'Εκτός λειτουργίας',
  solar: 'Ηλιακός συλλέκτης', pump: 'Αντλία θερμότητας', resistance: 'Αντίσταση', tank: 'Δοχείο αποθήκευσης', shower: 'Ζεστό νερό', cold: 'Είσοδος κρύου νερού',
  upper: 'Άνω στρώμα', lower: 'Κάτω στρώμα', tankTemperature: 'Θερμοκρασία δοχείου', pumpTankReading: 'Αισθητήρας δοχείου της αντλίας', available: 'Διαθέσιμο ζεστό νερό', showers: 'Διαθέσιμα ντους',
  electricity: 'Ρεύμα σήμερα', solarToday: 'Ηλιακή θερμότητα σήμερα', perShower: 'ανά ντους', estimated: 'Εκτίμηση', readiness: 'Ετοιμότητα ζεστού νερού',
  readyNow: 'Έτοιμο τώρα', readyAt: 'Εκτιμώμενη ώρα ετοιμότητας', noDemand: 'Καμία επικείμενη ζήτηση', noDeadline: 'Προβλέπεται έλλειψη',
  nextAction: 'Επόμενη ενέργεια', waiting: 'Αναμονή', at: 'στις', why: 'Γιατί αυτή η απόφαση;', compare: 'Σύγκριση στρατηγικών',
  horizon: 'Ορίζοντας σχεδιασμού', expectedCost: 'Εκτιμώμενο κόστος', plannedEnergy: 'Προβλεπόμενο ρεύμα', plannedSolar: 'Αξιοποιήσιμη ηλιακή θερμότητα', conservativeRisk: 'Έλλειψη στη συντηρητική πρόγνωση',
  shortfall: 'Προβλεπόμενη ακάλυπτη ζήτηση', updated: 'Ενημέρωση πρόγνωσης', close: 'Κλείσιμο', capacity: 'Χωρητικότητα', stored: 'Θερμότητα πάνω από τη θερμοκρασία εισόδου', loss: 'Απώλειες τελευταίου διαστήματος',
  predictedTank: 'Προβλεπόμενη άνω θερμοκρασία', efficiency: 'Απόδοση συλλέκτη', irradiance: 'Ακτινοβολία στον συλλέκτη', output: 'Θερμική ισχύς',
  planned: 'Προγραμματισμένη λειτουργία', todaySolar: 'Υπόλοιπο ηλιακό δυναμικό σήμερα', power: 'Ηλεκτρική ισχύς', cop: 'Συντελεστής απόδοσης (COP)', supply: 'Παροχή ζεστού νερού',
  unmet: 'Ακάλυπτη ζήτηση', noPlan: 'Δεν προβλέπεται λειτουργία', delivered: 'Παροχή στο τελευταίο διάστημα', nextDay: 'Επόμενη ημέρα',
  fresh: 'Ζωντανή πρόγνωση', cached: 'Αποθηκευμένη πρόγνωση', demoWeather: 'Καιρός επίδειξης', manualWeather: 'Ρύθμιση καιρού', now: 'Τώρα',
  welcome: 'Καλώς ήρθατε στο HelioPilot', headline: 'Ζεστό νερό τη σωστή στιγμή.', welcomeCopy: 'Δείτε πώς ο ήλιος, η αντλία θερμότητας και το δοχείο συνεργάζονται για τις ανάγκες του σπιτιού σας.',
  tryDemo: 'Άμεση δοκιμή επίδειξης', startSetup: 'Ρύθμιση κατοικίας', back: 'Πίσω', next: 'Συνέχεια', begin: 'Έναρξη προσομοίωσης',
  setupProgress: 'Πρόοδος ρύθμισης', finishTitle: 'Η κατοικία είναι έτοιμη', finishCopy: 'Το HelioPilot θα δημιουργήσει το πρώτο σχέδιο θέρμανσης με βάση το πρόγραμμά σας και την τοπική πρόγνωση.',
  tankSetup: 'Δοχείο αποθήκευσης', solarSetup: 'Ηλιακοί συλλέκτες', pumpSetup: 'Εικονική αντλία θερμότητας', resistanceSetup: 'Ηλεκτρική θέρμανση νερού',
  householdSetup: 'Νοικοκυριό και ντους', tariffSetup: 'Τιμολόγιο ρεύματος', preferenceSetup: 'Προτίμηση βελτιστοποίησης',
  offlineStore: 'Ο τοπικός χώρος δεν είναι διαθέσιμος. Οι αλλαγές διατηρούνται για αυτήν την περίοδο χρήσης.', error: 'Ο υπολογισμός δεν ολοκληρώθηκε. Δοκιμάστε ξανά.',
  weatherConditions: 'Καιρός στο επόμενο διάστημα θέρμανσης', alternative: 'Εναλλακτική', result: 'Αποτέλεσμα', chooseLanguage: 'Switch to English',
  elapsed: 'Διαστήματα προσομοίωσης 15 λεπτών', input: 'Ηλεκτρική ισχύς εισόδου', forecastLink: 'Προβολή πρόγνωσης', waterLabel: 'διαθέσιμα', heatLabel: 'θερμ.',
}

const reasons: Record<Language, Record<PlanReason, string>> = {
  en: {
    ready: 'Stored heat can cover the upcoming demand.',
    solar: 'Waiting for solar heat before using electricity.',
    warmer: 'Heating while outdoor conditions improve heat pump efficiency.',
    cheap: 'Heating in a lower-cost tariff window.',
    reduceLoss: 'Heating closer to demand to limit storage losses.',
    heatPump: 'Using the heat pump to meet the scheduled demand.',
    boost: 'The plan includes an electric boost to cover demand.',
    shortfall: 'The available heating capacity cannot cover the full request.',
    urgent: 'Using the fastest feasible simulated heating plan.',
    conservative: 'Preheating to cover a darker solar forecast.',
    away: 'Regular hot water demand is paused during your absence.',
  },
  el: {
    ready: 'Η αποθηκευμένη θερμότητα καλύπτει την επερχόμενη ζήτηση.',
    solar: 'Αναμονή για ηλιακή θέρμανση πριν χρησιμοποιηθεί ρεύμα.',
    warmer: 'Θέρμανση όταν ο καιρός βελτιώνει την απόδοση της αντλίας.',
    cheap: 'Θέρμανση σε ζώνη χαμηλότερης χρέωσης.',
    reduceLoss: 'Θέρμανση πιο κοντά στη ζήτηση για λιγότερες απώλειες.',
    heatPump: 'Η αντλία θερμότητας καλύπτει την προγραμματισμένη ζήτηση.',
    boost: 'Το σχέδιο περιλαμβάνει ηλεκτρική ενίσχυση για την κάλυψη της ζήτησης.',
    shortfall: 'Η διαθέσιμη ισχύς δεν καλύπτει ολόκληρη τη ζήτηση.',
    urgent: 'Εφαρμόζεται το ταχύτερο εφικτό σχέδιο προσομοίωσης.',
    conservative: 'Προθέρμανση για την περίπτωση χαμηλής ηλιοφάνειας.',
    away: 'Η τακτική ζήτηση ζεστού νερού έχει παύσει κατά την απουσία σας.',
  },
}

const alternatives: Record<Language, Record<AlternativeId, string>> = {
  en: { electric: 'Electric only', fixed: 'Fixed evening heat pump', extended: 'Extended heat pump', reactive: 'Reactive thermostat', solarReactive: 'Solar + thermostat', predictive: 'HelioPilot', passive: 'Solar and passive storage', immediate: 'Heat immediately', pumpOnly: 'Heat pump without boost' },
  el: { electric: 'Μόνο αντίσταση', fixed: 'Βραδινή αντλία', extended: 'Εκτεταμένη αντλία', reactive: 'Συμβατικός θερμοστάτης', solarReactive: 'Ήλιος + θερμοστάτης', predictive: 'HelioPilot', passive: 'Ήλιος και παθητική αποθήκευση', immediate: 'Άμεση θέρμανση', pumpOnly: 'Αντλία χωρίς ενίσχυση' },
}

export const copy = { en, el }
export const planReason = (language: Language, reason: PlanReason) => reasons[language][reason]
export const alternativeName = (language: Language, id: AlternativeId) => alternatives[language][id]
export const locale = (language: Language) => language === 'el' ? 'el-GR' : 'en-GB'
export const number = (language: Language, value: number, digits = 0) => new Intl.NumberFormat(locale(language), { maximumFractionDigits: digits }).format(value)
export const euros = (language: Language, value: number) => new Intl.NumberFormat(locale(language), { style: 'currency', currency: 'EUR' }).format(value)
export const time = (language: Language, at: number, timeZone: string) => new Intl.DateTimeFormat(locale(language), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at)
export const date = (language: Language, at: number, timeZone: string) => new Intl.DateTimeFormat(locale(language), { weekday: 'long', month: 'long', day: 'numeric', timeZone }).format(at)

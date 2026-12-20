import type { Language } from '../app/types'
import type { PlanWeatherProjection } from '../core/types'
import { euros, number } from '../localization/app'

const scenarioNames: Record<Language, Record<PlanWeatherProjection['scenario'], string>> = {
  en: { expected: 'Expected conditions', adverse: 'Adverse conditions', favorable: 'Milder or sunnier' },
  el: { expected: 'Αναμενόμενες συνθήκες', adverse: 'Δυσμενείς συνθήκες', favorable: 'Πιο ήπιος ή ηλιόλουστος καιρός' },
}

export function WeatherPlanScenarios({ language, projections, bufferedDemand = false }: {
  language: Language
  projections: readonly PlanWeatherProjection[]
  bufferedDemand?: boolean
}) {
  if (projections.length < 2) return null
  const greek = language === 'el'
  return (
    <section className="weather-plan-scenarios" aria-label={greek ? 'Σενάρια πρόγνωσης' : 'Forecast scenarios'}>
      <h3>{greek ? 'Σενάρια πρόγνωσης' : 'Forecast scenarios'}</h3>
      <p>{greek ? 'Πώς αποδίδει το ίδιο πλάνο σε διαφορετικές συνθήκες.' : 'How the same heating plan performs in different conditions.'}
        {bufferedDemand && (greek ? ' Το δυσμενές σενάριο περιλαμβάνει 15% μεγαλύτερη προγραμματισμένη κατανάλωση.' : ' The adverse scenario includes 15% more scheduled water use.')}</p>
      <ul className="weather-plan-scenarios__list">
        {projections.map(({ scenario, electricityKWh, costEUR, shortfallL, predictedAtStartC, temperatureService }) => {
          const missed = temperatureService.checkpoints - temperatureService.compliantCheckpoints
          return (
            <li key={scenario} data-weather-scenario={scenario}>
              <strong>{scenarioNames[language][scenario]}</strong>
              <span>{number(language, electricityKWh, 2)} kWh · {euros(language, costEUR)}</span>
              {predictedAtStartC !== null && <small>
                {number(language, predictedAtStartC, 1)}°C {greek ? 'στην έναρξη' : 'at the start'}
              </small>}
              {temperatureService.checkpoints > 0 && <small data-missed={missed > 0}>
                {temperatureService.compliantCheckpoints}/{temperatureService.checkpoints} {greek ? 'έλεγχοι θερμοκρασίας εντός στόχου' : 'temperature checks in range'}
              </small>}
              {shortfallL > .01 && <small data-missed="true">
                {number(language, shortfallL, 1)} L {greek ? 'ακάλυπτα' : 'unmet'}
              </small>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

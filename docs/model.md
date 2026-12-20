# Thermal model and predictive control

HelioPilot advances an independent simulation clock in 15-minute intervals. The tank, weather, tariff, household demand and device state form the inputs to each interval. Power values are interval averages in kW. Reported energy is power integrated over the interval in kWh. Browser playback controls how often a simulated interval advances.

## Tank, losses and shower demand

The tank stores its upper and lower temperatures. The editable upper fraction defaults to 55% of the editable 200 L capacity. The model approximates water density as 1 kg/L and uses a specific heat of 4.186 kJ/kg/K. Energy above the configured inlet reference is `4.186 / 3600 × Σ(volumeL × (temperatureC − inletC))` kWh. An overturning tank mixes to the volume-weighted temperature. Heat from the solar coil and the heat pump enters the lower layer and warms both layers through buoyancy once the lower layer catches up with the upper layer. Resistance heats the upper layer.

Heat exchange with the room uses the configurable insulation conductance in W/K. It uses exponential decay over the interval and allocates conductance by layer volume. The ambient boundary is limited to the model's liquid operating range. The inter-layer conductance also uses an exponential update and transfers equal energy out of one layer and into the other. The closed-interval energy balance includes accepted heat from all devices, ambient heat exchange, and the thermal energy withdrawn at the tank outlet. Tank capacity, conductance, inlet temperature, room temperature and the maximum stored temperature are adjustable in Settings.

The household config defines mixed shower volume as shower minutes multiplied by flow. Daily demand derives from the number of people, showers per person and active guest count. The model divides the daily total across the day’s windows, then across matching intervals by overlapping minutes. Overnight windows belong to the day they start. At daylight saving transitions, actual 15-minute intervals share the window's volume. If a single window falls entirely inside the spring-forward gap, its volume moves to the first real interval after the gap. The tariff uses the first matching local band, prorated by the minutes in each band when rates change inside a slot. The planner and simulation advance by elapsed UTC time, so repeated hours have distinct timestamps.

During a draw, cold inlet water displaces the lower layer, which in turn feeds the upper layer. The model treats each layer as internally well mixed and solves the two displacement equations analytically. It computes the mixed volume at the requested shower temperature by blending above-target outlet water with inlet water until the outlet cools below the target. Further draw contributes to unmet demand and still removes energy. Estimated usable water and available showers depend on both layers, the inlet temperature and the target shower temperature. The tank’s capacity is a separate quantity. When the mains temperature meets the request, mains water satisfies the draw directly.

The interval applies losses and available heat before extraction. It models quarter-hour-average conditions and cannot resolve individual minute-scale transients, piping losses, standby consumption or the hydraulics of a particular tank.

## Solar thermal

The collector uses irradiance `G` on the configured tilt and compass azimuth, with north `0°` and south `180°`. Cloud effects already present in irradiance are carried into the thermal model. A shading multiplier between zero and one applies to `G`. The collector fluid proxy is the lower layer plus 4 °C. With `ΔT` equal to the positive difference between that proxy and outdoor air, gross available solar power in watts is

```text
areaM2 × max(0, opticalEfficiency × G × shading − a1 × ΔT − a2 × ΔT²)
```

`a1` is in W/m²/K and `a2` is in W/m²/K². Demonstration settings use `0.73`, `3.7` and `0.013`, respectively. Flat-plate and evacuated-tube selections give editable illustrative coefficients. The collector contributes zero at night. Its reported power and efficiency reflect heat that the tank can accept within its temperature limit. Availability is passive and the optimizer has no solar on/off action.

## Heat pump and resistance

The illustrative COP table has temperature lift in °C as its independent variable. The model interpolates neighboring points and holds the nearest point outside the table range. Delivery temperature is approximated by the lower layer plus 7 °C, bounded by the pump limit. Startup and cold, humid conditions reduce COP. Outdoor temperature also adjusts available thermal capacity. Nominal thermal power, nominal electrical power, rated capacity and operating envelope cap the achievable output. It computes electricity from actual accepted heat divided by COP.

The planner includes pump minimum-on and minimum-off duration using whole simulation steps. Operating limits take precedence and may force the heat pump to stop. If the tank can accept only part of an interval's offered heat, reported run time is prorated. Electric resistance converts its configured electrical power to tank heat at unity efficiency and charges only for accepted heat. Both sources act within the configured maximum storage temperature. The thermal model separates tank losses from the efficiency of the heating device.

## Model predictive control

The optimizer rolls forward candidate combinations of idle, heat pump, resistance and both over up to 48 hours. A bounded beam retains the best feasible candidates across a spread of tank temperatures and pump-cycle states. It compares available power, loss, tariffs and service at each step. An urgent request looks for the earliest ready interval over six hours while still accounting for scheduled demand. Each step applies only the first authorized simulation action, then recomputes from the new state. The browser uses a worker for a full-day rollout and baseline comparison.

The search compares modeled unmet liters before its weighted objective. Electricity, thermal losses and cycle penalties use kWh-equivalent scores. Electricity cost uses a normalization of €0.25 per kWh-equivalent. Costs reported to the user still use the configured tariff. Availability mode plans with the conservative weather series and a 15% demand buffer. Other modes consider colder, less sunny weather according to forecast confidence. Returned planned measures use the expected weather. A conservative replay checks the same action sequence for readiness and shortfall. Calculated counterfactuals include continuing without purchased heat, forcing an immediate heating request, and allowing the heat pump without resistance.

The optimizer estimates readiness from sufficient usable stored water for the next window or urgent request. A window may be served even when full volume never sits in the tank at once, because heating can continue between draws. Feasibility reflects modeled delivery and any urgent deficit. The finite beam and 15-minute resolution make the chosen result approximate. A reported shortfall reflects the best modeled schedule found under the configured limits and forecast.

## Comparison and calibration

Baseline comparisons start from the same tank and replay the same weather, demand and tariffs. Resistance-only, fixed 18:00–20:00 pump and extended 17:00–23:00 pump use restricted equipment sets. Reactive control and solar-reactive control use the same local thermostat logic, with solar gain enabled for the latter. Solar-reactive and predictive control share the same equipment. Comparing those two pairs shows the distinction between adding solar and changing the controller. The predictive baseline replans every interval with a 24-hour horizon. Service is delivered liters divided by requested liters. Electricity savings are shown only for equivalent delivered volumes with a positive baseline. End-of-run tank temperatures may differ between strategies.

Prediction history records simulated temperatures, interval gains, equipment runtime, demand, electricity and differences from predictions. Forecast, equipment, and demand parameters are separate from observations. The default coefficients and weather weights are demonstration settings pending calibrated measurements.

# Adaptive calibration, tariffs and analytics

## Observation replay

Import a CSV or JSON file in **Settings → Advanced settings → Thermal calibration**. Replay runs in a worker. It separates simulations, imported installation observations and measured observations from the box logger. Only sufficiently supported imported or measured observations can affect household planning. Uploads stay in the browser. The persisted state retains bounded fits, counts, validation errors and the latest processed time per source.

Use elapsed intervals lasting 5–120 minutes. Each timestamp must be epoch milliseconds or ISO 8601 with an explicit UTC offset. The sample below uses one tank sensor in `upperStartC` and `upperEndC`. Add both `lowerStartC` and `lowerEndC` if those measurements are available. Optional columns are `roomC`, `humidityPct`, `heatPumpElectricityKWh`, `resistanceElectricityKWh` and `heatPumpStarts`. Meter fields are interval energy in kWh.

```csv
startAt,endAt,upperStartC,upperEndC,outdoorC,tiltedWm2,drawL,heatPumpMinutes,resistanceMinutes
2026-12-06T00:00:00+02:00,2026-12-06T01:00:00+02:00,51,50.7,7,0,0,0,0
```

Two-layer logs support estimates of heat pump output, COP when metered, outdoor and water temperature response, passive losses, solar gain, resistance retention and startup behavior. The fitter uses intervals that isolate each effect and records demand recovery fits for diagnosis. It scores each observation using the parameters available before that interval. Sparse or degraded fits keep the initial model. The same installation key preserves learning when profile sources are refreshed, and the optional reset affects that installation only.

A first-day estimate can affect the next plan after 24 elapsed hours with at least 12 logged hours. Each adjustment requires eight qualifying samples, at least 1.5 hours of relevant activity and an improvement on four or more later samples scored before fitting them. First-day heat pump estimates fade back to the equipment profile outside the observed air and water temperatures. The original equipment limits remain in use.

With one sensor, contiguous intervals with rising temperatures during isolated heat pump operation can establish an effective warm-up rate. That estimate can make the planner allow more heating time under similar conditions. Separate estimates of delivered heat and COP require both tank layer measurements and, for COP, meter data.

## Solar learning

The planner starts from the collector model. During intervals with usable sunlight, no draw and both auxiliary heaters off, it subtracts passive tank losses from the observed change in stored heat. It learns how the collector estimate changes with irradiance on the collector plane and the temperature difference between the collector loop and the outdoor air. It checks each new sample against the earlier fit before updating, and falls back toward the collector model as the predicted conditions move outside those observed in the log. It skips intervals close to the tank limit.

One tank sensor can support a conservative solar correction during sustained rises across contiguous intervals. Two sensors let the planner estimate heat stored in both layers and make corrections in either direction.

For automatic replay on the box, set `HELIOPILOT_OBSERVATIONS_FILE` in `/etc/heliopilot/controller.env` to the absolute path of a readable CSV or JSON file from the installation's data logger. The logger should replace the file atomically with a rolling snapshot up to 2 MB. Include only completed intervals. For each interval, use the average irradiance on the collector plane and outdoor temperature over the measurement window, together with the recorded draw and heater runtimes. Supply zero for activity only when it was verified to be absent.

The configured household checks the log when setup finishes and every five minutes while the app is open. It replays still-available intervals when reopened. Learning is saved in that browser. Resetting calibration lets the next new measurement start a fresh fit. Automatic fitting requires intervals that record actual water draw and heater runtime. The box's separate telemetry log stores the live tank, DHW and relay readings for diagnosis. CSV and JSON imports also support solar learning.

## Solar learning on the box

The box checks recent completed daylight hours against the Open-Meteo satellite estimate of radiation on the configured collector plane. It uses only well-covered hours with the relay and DHW reported off, a sustained tank temperature rise and no observed drop. It excludes weak sunlight, saturated tank temperatures and unexplained large gains. With one tank sensor and no flow meter, the result is an estimate of the tank's observed warm-up, with uncertainty from stratification, unmeasured water use and local shading.

The existing collector model provides the initial forecast. The box starts blending in a small correction per irradiance range after the first usable observation. Its adjustment receives more weight after at least eight usable hours across at least three dates in that range. It requires the auxiliary heaters to have been off in the preceding half-hour and allows for the resolution of whole-degree tank readings. The learned samples persist on the box and apply only to matching collector, tank and location settings. The live plan shows the estimated solar heat for the next 24 hours and the latest usable observation.

## Electricity cost

The rate for a slot includes fixed per-kWh pricing, recurring time-of-use rules, or an explicit timestamped interval, plus applicable variable charges. Overlaps in imported intervals are rejected. Price boundaries inside a 15-minute slot are prorated, assuming uniform consumption in that slot. Cost is simulated electrical energy multiplied by the applicable price. Estimates exclude fixed monthly fees.

```csv
startAt,endAt,rateEURPerKWh
2026-12-06T13:00:00+02:00,2026-12-06T16:00:00+02:00,0.17
```

Optional [Energy-Charts day-ahead market pricing](https://api.energy-charts.info/#/prices/price_price_get) is available on localhost for private/internal use. The provider converts €/MWh to €/kWh and attaches source terms. Prices are wholesale-indexed estimates. Unpublished hours use the configured tariff. A public deployment can still use fixed, recurring or imported residential prices.

Insights aggregates simulated metrics by day, week and month. Recent cycles group adjacent powered intervals. Efficiency groups calculate COP as summed heat divided by summed electricity across each range. The annual run-rate is available after at least seven complete archived simulation days. Its variation range is derived from those days.

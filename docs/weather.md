# Weather forecasts

## Provider and time basis

HelioPilot requests hourly forecasts from the Open-Meteo Forecast API for the household coordinates and collector geometry. It retrieves near-surface temperature, humidity, cloud cover and wind speed, direct and diffuse horizontal radiation, shortwave radiation, direct normal irradiance, global tilted irradiance, sunrise and sunset. It requests nine dates to support eight complete days of radiation, covering the current day plus the next seven. Models and locations with shorter coverage can yield a shorter outlook. The [Weather Forecast API documentation](https://open-meteo.com/en/docs) describes the returned variables and model availability.

Collector azimuth is a compass bearing in HelioPilot. The provider adapter subtracts 180° to send it in Open-Meteo’s south-zero convention. Radiation is an hourly average timestamped at the end of the source interval. HelioPilot moves it to the start of the corresponding interval, where it stays constant over the four 15-minute integration steps. Temperature, humidity, cloud cover, and wind are samples at the indicated time. Hourly timestamps are stored as UTC epoch milliseconds and grouped into local calendar dates using the household’s IANA time zone, including daylight saving changes.

## Models and uncertainty

| Model | Open-Meteo ID | Default weight |
| --- | --- | ---: |
| ECMWF IFS 0.25° | `ecmwf_ifs025` | 40% |
| NOAA GFS seamless | `gfs_seamless` | 25% |
| DWD ICON seamless | `icon_seamless` | 35% |

The weights are uncalibrated starting assumptions. The adapter renormalizes them per variable and per hour over the available values. Set a model’s weight to zero to exclude it. If all weights are zero, HelioPilot uses the defaults. If a location lacks a usable explicit model bundle, the adapter tries Open-Meteo Best Match with reduced confidence. More data sources can be added behind the `WeatherProvider` interface. The per-member [Open-Meteo Ensemble API](https://open-meteo.com/en/docs/ensemble-api) offers a future source of uncertainty information. The current version derives scenarios from the three deterministic model outputs.

The expected scenario is the weighted mean. Conservative and optimistic scenarios reduce or increase temperature and irradiance using 1.5 times the weighted standard deviation, with bounds to keep the planning range useful. When an hour has only one model, the planning assumptions are ±2.5°C and ±30% irradiance. The scenarios provide planning sensitivity bounds without a probability interpretation. Confidence reflects the near-term cross-model range and data coverage, using the next 24 hours and daylight intervals for irradiance. A mean range above 5°C or 200 W/m², or insufficient model overlap, yields low confidence. A range above 2.5°C or 90 W/m² or the use of estimated fields yields medium confidence when overlap is sufficient. Remaining forecasts have high confidence.

When a model lacks tilted irradiance, HelioPilot calculates it from the available horizontal and beam/diffuse components with local sun geometry, isotropic sky diffuse radiation and 20% ground reflectivity. If only global horizontal radiation is available, the Erbs relation supplies the diffuse fraction. Cloud effects are already included in the underlying source radiation. Solar position uses NOAA’s approximate fractional-year equations. [NOAA solar equations](https://www.gml.noaa.gov/grad/solcalc/solareqns.PDF) · [Erbs, Klein and Duffie, 1982](https://doi.org/10.1016/0038-092X(82)90302-4)

HelioPilot records fields where it used derived radiation, short-gap interpolation or a supplemental default. If no model supplies wind, humidity or cloud cover, the defaults are 0 km/h, 70% and 50%, respectively. Missing ancillary radiation components have a zero display estimate when tilted irradiance is available. If essential fields lack continuous usable coverage from the current hour through the following 48 hours, the provider rejects the forecast. Estimated sunrise and sunset are calculated from local solar geometry when the provider omits them. On polar days the value may be absent.

## Caching and offline operation

- The application checks for updates on entry, on network restoration and every 30 minutes while open. A forecast request includes coordinates, timezone, tilt and azimuth. Changes to model weights reuse the same underlying cached data when it is fresh.
- Successful fetches go to IndexedDB with an in-memory backup for browsers that restrict storage. Requests deduplicate across consumers. A forced refresh can bypass the 30-minute freshness window after a five-minute per-location cooldown. Failed requests retry after at least one minute and honor an HTTP 429 `Retry-After` header when available.
- Live identifies a successfully retrieved forecast. Cached identifies reuse of the last valid payload, even when a network connection is available. Cached data over six hours old carry low confidence. The adapter rejects cache entries over 48 hours old or without adequate coverage.
- With neither a usable API response nor cache, HelioPilot uses deterministic demonstration weather labeled Demo. It uses approximate sun geometry and seasonal temperature to let simulation continue offline. Manual geocoding has a built-in selection of Greek cities when the API is unreachable.

## Attribution and service limits

Weather data are provided by Open-Meteo under CC BY 4.0, using model inputs from ECMWF, NOAA NCEP and DWD. HelioPilot aligns times, converts units, fills some missing values, blends models and derives planning scenarios. Geographic search uses GeoNames through Open-Meteo. [Open-Meteo](https://open-meteo.com/) · [Open-Meteo licence and model sources](https://open-meteo.com/en/licence) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [GeoNames](https://www.geonames.org/)

The bundled public endpoint is for noncommercial use. Open-Meteo’s published free API limits are under 600 calls per minute, 5,000 per hour and 10,000 per day. One multi-model request can count as multiple calls. Commercial deployments need an appropriate Open-Meteo subscription or a separately configured provider, such as a self-hosted deployment subject to the applicable licenses. Keep any paid provider key server-side. [Open-Meteo terms](https://open-meteo.com/en/terms) · [Open-Meteo pricing](https://open-meteo.com/en/pricing)

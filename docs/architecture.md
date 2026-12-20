# HelioPilot architecture

## Implementation plan

1. Establish a strict TypeScript PWA, navigation, localization and design tokens.
2. Build the dashboard around an interactive SVG of the tank and its energy flows.
3. Normalize weather model outputs and provide cached and demonstration weather.
4. Implement a two-layer thermal model, virtual adapters, household demand and timed tariffs.
5. Apply deterministic predictive scheduling to the same physics used for simulation.
6. Connect the forecast, schedules, lab, strategy comparisons, history and onboarding.
7. Verify constraints in unit tests and run the installed web build at mobile and desktop sizes.

## Boundaries

- `src/core` owns the physical calculations, device contracts, household demand, comparisons and optimizer. It runs without a browser or React.
- `src/weather` normalizes provider data into hourly epoch timestamps and scenarios. Model observations and simulation outcomes have separate representations.
- `server/hardware` and `src/hardware` discover exact models, normalize sourced performance points and cache selected profiles. `src/adaptive` fits bounded thermal corrections using separately tracked observation origins. `src/core/cost.ts` handles tariff intervals, cost and derived metrics.
- `src/app` coordinates a single authoritative simulation state. Worker jobs run the pure planner and simulations off the main thread. A job revision protects against stale results.
- `src/storage` saves local settings, virtual state and history in IndexedDB. Weather has its own freshness policy.
- `src/screens`, `src/components` and `src/localization` display plans and measurements and expose household-level controls. Flow activity comes from the most recent simulated interval.
- The production service worker precaches the app shell and graphics for offline use after the first visit. The simulation also supports an explicit demonstration forecast.

## Initial model choices

Use elapsed 15-minute steps on a UTC time axis and evaluate recurring demand and tariffs in the household’s time zone. Tank heat storage is calculated in kWh using a hot upper and cooler lower volume. Solar is passive and contributes only heat the tank can accept. The planner uses model-specific temperature-dependent performance or the demonstration COP curve. Temperature checkpoints, water delivery and equipment bounds take priority over the weighted energy objective. The core stays independent of device execution, and the readiness validator is an extension point for a future commissioned adapter.

## Design system

HelioPilot uses deep teal ink on a pale mineral canvas, with jade for heat pump power, amber for solar, lavender for electric resistance, blue for cold water and warm orange for hot water. The flow diagram uses a dark teal field and a split tank to make stratification visible. Inter supports both Greek and English. Opaque content surfaces keep body copy legible. The bottom navigation and focused controls use selective blur and highlights, with opaque and increased-contrast alternatives. Motion follows actual changes to the tank and energy paths.

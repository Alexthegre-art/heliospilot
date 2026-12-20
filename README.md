# HelioPilot

HelioPilot plans domestic hot water around your solar collectors, heat pump or electric heating element. It uses weather forecasts, electricity prices and your schedule to estimate when to heat the tank and what it will cost.

The installable web app starts in Greek. Switch to English on the welcome screen or in Settings. Try the Athens demo or set up your own household. Simulation works without connected devices.

## Run locally

Use Node.js 24 LTS and pnpm. Run these commands from the project directory.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) and choose **Try demo immediately**, or go through the household setup. Use the controls on Home to advance the virtual clock or open **Insights → Simulation Lab** for scenario testing and time controls.

## Set up your household

1. Choose **Set up my household** and enter the tank capacity in litres.
2. Select your heat sources. Enter the solar collector area in m² and/or the electric element rating in kW. If you have a heat pump, search for its make and model. A saved name without verified specifications is excluded from estimates.
3. Choose the days, time window and target temperature. Select **Begin simulation**.
4. Open **Settings** to replace the Athens location and illustrative electricity price, adjust collector orientation and review the equipment parameters.

Each browser profile saves its own household locally. An optional authenticated gateway shares one household across browsers. Use a separate controller and gateway for each installation.

## Optional live monitoring

The Node server can monitor one compatible Tuya LAN relay and one KJRH-120F heat pump via iLetComfort. The model search only configures the simulation.

1. Copy [.env.example](.env.example) to `.env` in the project root. Fill only the sections you use. Quote values containing spaces or `#`. Keep this file private.
2. For Tuya, enter the relay's LAN IP, device ID, local key, protocol version and switch datapoint. For iLetComfort, enter your account, full device code, region and authorized client parameters. An account alone is insufficient.
3. Run `pnpm build` then `pnpm start`. Open [the local dashboard](http://127.0.0.1:4173) and check **Settings → Local controller**. Restart the server after editing credentials.

The example leaves physical heating commands disabled. Keep the local server private. See [hardware integration](docs/hardware.md) for controller limits and box deployment.

**Upgrading an existing box** — Add the four `HELIOPILOT_ILET_*` client parameters from the example to `/etc/heliopilot/controller.env` if using iLetComfort. Set `HELIOPILOT_PUBLIC_ORIGIN=https://your-domain.example` in `/etc/heliopilot/remote-auth.env` if using the gateway. Replace the example with your HTTPS origin without a trailing slash before restarting services.

## Test and build

```sh
pnpm check
pnpm test
pnpm benchmark:planner
pnpm exec playwright install chromium
pnpm test:e2e
pnpm build
pnpm start
```

The browser suite builds the production app and tests desktop and phone layouts. To use locally installed Google Chrome, set `HELIOPILOT_BROWSER_CHANNEL=chrome` in the test shell. `pnpm start` serves the production bundle and hardware research API on port 4173. Deploy the Node server behind HTTPS to retain online research. A static HTTPS deployment serves cached profiles and the simulation, with automatic research requiring the same-origin API. On localhost or HTTPS, the production build precaches app resources for offline reload after the first visit. Use the browser’s install action, or **Share → Add to Home Screen** in Safari on iPhone.

## What's included

- **Home** shows recent virtual device readings, storage stratification, hot water readiness and the evidence behind the current decision.
- **Forecast** shows hourly weather, 48-hour planned activity and a seven-day weather outlook with model uncertainty.
- **Schedule** sets temperature and readiness windows. Advanced demand retains temporary guests, away and holiday modes and manual draw events. A separate action requests priority hot water.
- **Simulation Lab** runs 17 preset scenarios and supports faster playback, jumps and overrides. The new cases cover two temperature windows, three unexpected draws, humid frost, tariff peaks, uncertain solar gain, a late forecast improvement and recovery shortly before demand.
- **Insights** compares conventional and predictive control with the same equipment and reveals other policies on demand. It calculates savings only when both controllers deliver equivalent hot-water service.
- **Settings** keeps equipment research, tariff imports and per-installation calibration. The floating navigation uses the Glisse TabBar.

## Models and deployment

- [Architecture and design system](docs/architecture.md)
- [Thermal model and optimization assumptions](docs/model.md)
- [Weather integration, attribution and licensing](docs/weather.md)
- [Hardware integration](docs/hardware.md)
- [Equipment research and coverage](docs/equipment-research.md)
- [Temperature scheduling, scenario selection and benchmark](docs/temperature-control.md)
- [Calibration, tariffs and analytics](docs/adaptive.md)

Demonstration equipment and unknown installation parameters use labeled assumptions. Live research coverage depends on the available sources and documented model variants. The bounded optimizer searches for feasible schedules and reports projected shortfalls. Weather, observations and history are stored locally. Playback runs while the app is open. The public Open-Meteo endpoint is intended for noncommercial use. This release simulates equipment.

# Hardware integration

See [.env.example](../.env.example) for the monitoring settings. For iLetComfort, provide authorized values for `HELIOPILOT_ILET_APP_SECRET`, `HELIOPILOT_ILET_CLIENT_ID`, `HELIOPILOT_ILET_CLIENT_SECRET` and `HELIOPILOT_ILET_PASSWORD_KEY` alongside your device and account. The monitor stays inactive when any required value is missing.

HelioPilot runs the simulator in the browser and can calculate a separate plan on the box from the saved household, measured tank temperature and weather. For a locally approved setup revision, the box can request timed electric resistance operation on the commissioned Smart Life relay and can request KJRH-120F DHW at the unit’s existing setpoint. DHW start and stop check fresh device status and preserve climate settings. The system retries expiry when communication returns. The first scheduled use of the heat pump still requires hardware verification.

Build the box planner with `node scripts/build-box-planner.mjs` and install the generated `dist-box/heating-planner.mjs` alongside the remote gateway. The authenticated plan is visible in Settings.

Review the saved household at `/var/lib/heliopilot-gateway/admin-setup.json` before running `sudo bash approve-heating.sh <reviewed setup revision>` from the box. Use resistance control only for the tested `switch_1` / `countdown_1` relay feeding the independently thermostated resistance in the measured tank. The script authorizes the reviewed revision. Saving a different revision suspends new commands until the new setup is reviewed locally. Remove `/etc/heliopilot/heating.env` and restart the controller and gateway services to disarm new commands. Started resistance pulses expire on the relay. The controller handles expiry of an owned DHW request, including after disarming or rebooting.

## Local controller on the box

The production server also supports polling one authorized Tuya relay over its LAN. Run `pnpm build` on the build machine and deploy the app and production dependencies to the box. On a compatible Linux box with Node.js 24 and systemd, install the following unit as `heliopilot.service`. Use the absolute path to the box's Node executable and set the service directory to the deployed checkout.

```ini
[Unit]
Description=HelioPilot local controller
Wants=network-online.target
After=network-online.target

[Service]
DynamicUser=yes
WorkingDirectory=/opt/heliopilot
EnvironmentFile=/etc/heliopilot/controller.env
ExecStart=/usr/bin/node server/start.ts
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Set `HELIOPILOT_RELAY_IP` to the relay's private address from the router's DHCP table and reserve that address for the relay. Set `HELIOPILOT_RELAY_ID`, `HELIOPILOT_RELAY_KEY`, `HELIOPILOT_RELAY_PROTOCOL` and `HELIOPILOT_RELAY_SWITCH_DP` using data verified for that relay. Store the key in the controller's local environment file with restricted permissions. Set `HELIOPILOT_HOST` to the box's LAN address to open the dashboard from another device on that network. Enable and start `heliopilot.service` with `systemctl enable --now heliopilot.service` after installing the unit. This requires a compatible Linux boot image for the actual box.

The server checks the relay every 15 seconds independently of the dashboard. **Settings → Local controller** reports ON or OFF when a fresh boolean datapoint is available. A failed or stale reading is shown as unavailable. This connection only monitors the relay. Automatic physical heating needs commissioned interlocks and temperature telemetry before it can use the planner. The local polling path uses the relay key and a single configured LAN address. It makes no cloud API requests.

For a KJRH-120F iLetComfort heat pump, add `HELIOPILOT_ILET_ACCOUNT`, `HELIOPILOT_ILET_PASSWORD` and `HELIOPILOT_ILET_DEVICE` to the same restricted environment file. Set `HELIOPILOT_ILET_DEVICE` to the full device code shown in iLetComfort. The controller uses the European iLetComfort service by default. Set `HELIOPILOT_ILET_REGION=us` for a US account. Share the pump with a dedicated iLetComfort account so the mobile app can keep its own session. The controller polls the tank temperature, the hot-water setpoint and whether the DHW setting is enabled. The DHW setting can be enabled while the tank is idle. [iLetComfort model and session documentation](https://github.com/tgenov/ha-iletcomfort/blob/v0.55.1/docs/MODELS.md#171h120f-kjrh-120f-air-to-water-units)

## Adapter boundaries

The optional controller drop-in `deploy/rk322x/eco-dhw.conf` turns ECO off for an automatic DHW cycle and restores ECO after DHW is off. Writes preserve the device's ECO timer settings and are checked against fresh device status. A pending restoration survives controller restarts.

`src/core/devices.ts` defines temperature sensor, heat pump, resistance, solar, meter, tariff and clock contracts. Device telemetry carries its epoch timestamp and a quality flag for simulated, measured, stale or unavailable readings. Heat pump and electric heater contracts can advertise capabilities and optionally acknowledge a bounded operating request. Virtual devices expose simulated readings and the numerical performance estimates used by the thermal engine. The solar adapter supports passive telemetry. `WeatherProvider` and its weather request and forecast types live in `src/core/types.ts`.

Future MQTT, Home Assistant, ESPHome, Modbus or manufacturer integrations can run behind an adapter with measured status, explicit device capability discovery and independently verifiable command acknowledgments. A deployment can place that adapter in a local controller or backend process and give the PWA access only to authorized operations. Keep transport, credentials, reconnection, command identity and retry semantics inside the adapter. Keep physical parameters and calibration records in a separate data model.

## Safety and failure handling

Require valid commissioned limits and independent hardware safety interlocks at any future physical installation. Match equipment operating limits, minimum-cycle behavior and temperature policy to documented equipment and installation requirements. A manufacturer or qualified commissioning process must define storage, delivery and hygiene policies for the specific installation. `CommissionedSafetyPolicy` has an extension for a future hygiene program and fields for independent high-limit and anti-scalding safeguards.

Future command handling should verify sensor freshness, capability, safe operating conditions and authorization before accepting a request. Unavailable or stale data and lost communication should route to the equipment's commissioned fail-safe state. The request contract has an expiry and a per-request ID, with typed failure reasons for sensor, communication, limit and manual-stop events. A manual-stop policy can be represented separately from automatic optimization. Persist acknowledged state and update the next optimization input only with validated observations.

## Calibration inputs

Record measured temperatures, power, delivered demand and solar gain with timestamps and data quality. Compare predictions and observations at the same timestamps before estimating tank conductance, solar efficiency, capacity, COP or model-specific weather accuracy. `CalibrationSample` and `readCalibrationError` preserve whether an input is simulated or measured. Initial simulated history supports testing and replay. Physical behavior depends on real commissioning and measured data.

#!/bin/bash
set -euo pipefail

if [[ $(id -u) != 0 || ! ${1:-} =~ ^[[:xdigit:]-]{36}$ ]]; then
  printf 'Usage: sudo bash approve-heating.sh <reviewed setup revision>\n' >&2
  exit 1
fi

node_path=/opt/heliopilot/current/runtime/bin/node
[[ -x $node_path ]] || node_path=$(command -v node)
config=/var/lib/heliopilot-gateway/admin-setup.json
pump_mode=$("$node_path" -e '
  const { config, revision } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  if (revision !== process.argv[2] || !config?.household.windows.length || (!config.heatPump.enabled && !config.resistance.enabled)) {
    throw Error("Review the current setup, enable a heating source and save at least one hot-water window.");
  }
  process.stdout.write(config.heatPump.enabled ? "1" : "0");
' "$config" "$1")

umask 077
temporary=$(mktemp /etc/heliopilot/.heating.XXXXXXXX)
trap 'rm -f -- "$temporary"' EXIT
printf 'HELIOPILOT_HEATING_KEY=%s\nHELIOPILOT_APPROVED_SETUP_REVISION=%s\nHELIOPILOT_RELAY_COUNTDOWN_DP=9\nHELIOPILOT_DHW_ENABLED=%s\n' \
  "$(openssl rand -hex 32)" "$1" "$pump_mode" > "$temporary"
mv -fT -- "$temporary" /etc/heliopilot/heating.env
systemctl restart heliopilot.service heliopilot-gateway.service

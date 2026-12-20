#!/bin/bash
set -u
export LC_ALL=C

if [[ $(id -u) != 0 ]]; then
  printf 'Run this script as root or with sudo.\n' >&2
  exit 1
fi

iface=end0
log_dir=$(cd -- "$(dirname -- "$0")" && pwd)
log=$log_dir/ethernet-report.txt
if ! ( : > "$log" ) 2>/dev/null; then
  log=/tmp/heliopilot-ethernet-report.txt
fi
exec > >(tee "$log") 2>&1
printf 'HelioPilot Ethernet check\nReport: %s\n' "$log"
uname -sr
ip -br link

kernel_report() {
  dmesg | grep -Ei 'ethernet|gmac|dwmac|mdio|stmmac|rockchip.*phy' | tail -n 25
}

if [[ ! -e /sys/class/net/$iface ]]; then
  printf '\nInterface %s is missing.\n' "$iface"
  kernel_report
  exit 2
fi

printf '\nDriver: '
readlink -f "/sys/class/net/$iface/device/driver"
ip link set dev "$iface" down && ip link set dev "$iface" up || exit 3
if command -v ethtool >/dev/null; then
  ethtool -r "$iface" || true
fi

for (( attempt=0; attempt<12; attempt++ )); do
  [[ $(cat "/sys/class/net/$iface/carrier" 2>/dev/null) == 1 ]] && break
  sleep 1
done

if [[ $(cat "/sys/class/net/$iface/carrier" 2>/dev/null) != 1 ]]; then
  printf '\nNO-CARRIER after restart.\n'
  ip -br link show "$iface"
  command -v ethtool >/dev/null && ethtool "$iface"
  kernel_report
  exit 4
fi

printf '\nEthernet link recovered. Waiting for an IPv4 address.\n'
if systemctl is-active --quiet systemd-networkd; then
  networkctl reconfigure "$iface" || true
elif systemctl is-active --quiet NetworkManager; then
  nmcli --wait 15 device connect "$iface" || true
fi
for (( attempt=0; attempt<15; attempt++ )); do
  [[ -n $(ip -o -4 addr show dev "$iface" scope global) ]] && break
  sleep 1
done
ip -br -4 addr show dev "$iface"
if [[ -z $(ip -o -4 addr show dev "$iface" scope global) ]]; then
  printf 'Link is up, but DHCP did not assign an IPv4 address.\n'
  exit 5
fi

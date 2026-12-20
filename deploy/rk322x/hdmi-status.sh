#!/bin/sh

while :; do
  address=$(ip -o -4 addr show scope global | awk '{sub(/\/.*/, "", $4); printf "%s%s", separator, $4; separator = ", "}')
  release=$(cat /opt/heliopilot/current/RELEASE 2>/dev/null || printf 'pending')
  status=$(systemctl is-active heliopilot.service)
  printf '\033[2J\033[H'
  printf '\n  HELIOPILOT\n\n'
  printf '  Network IP   %s\n' "${address:-waiting for DHCP}"
  printf '  Hostname     %s\n' "$(hostname)"
  printf '  Controller   %s\n' "$status"
  printf '  Release      %s\n' "$release"
  printf '  Linux        %s\n' "$(uname -r)"
  printf '\n  Maintenance login: Ctrl+Alt+F1\n  This screen: Ctrl+Alt+F2\n'
  sleep 10
done

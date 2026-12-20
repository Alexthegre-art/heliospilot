#!/bin/bash
set -euo pipefail

if [[ $(id -u) != 0 || $(uname -s) != Linux || $(uname -m) != armv7l || ! -d /run/systemd/system ]]; then
  printf 'Run with sudo on the ARMv7 Linux box after it has booted.\n' >&2
  exit 1
fi

bundle=$(cd -- "$(dirname -- "$0")" && pwd)
desktop=false
if [[ ${1:-} == --desktop ]] || command -v xfce4-session >/dev/null; then
  desktop=true
  command -v xdg-open >/dev/null || { printf 'The graphical image needs xdg-open and a graphical web browser.\n' >&2; exit 1; }
fi
base=/opt/heliopilot
release=$(date -u +%Y%m%dT%H%M%SZ)
target=$base/releases/$release
mkdir -p "$base/releases"
mkdir -m 0755 "$target"
cp -a "$bundle/app/." "$target/"

if ! command -v node >/dev/null || ! node -e 'if (process.versions.node.split(".")[0] !== "22" || Number(process.versions.node.split(".")[1]) < 18) process.exit(1)'; then
  runtime=$(find "$bundle" -maxdepth 1 -name 'node-v22*-linux-armv7l.tar.xz' -print -quit)
  if [[ -z "$runtime" ]]; then
    printf 'Install Node.js 22.18+ for ARMv7 or place the official Node archive next to install.sh.\n' >&2
    exit 1
  fi
  (cd "$bundle" && sha256sum --check node-archive.sha256)
  mkdir "$target/runtime"
  tar -xJf "$runtime" --strip-components=1 -C "$target/runtime"
  export PATH="$target/runtime/bin:$PATH"
fi

node_path=$(command -v node)
if [[ ! -d "$target/node_modules/tuyapi" || ! -d "$target/node_modules/unpdf" ]]; then
  (cd "$target" && npm exec --yes --package=pnpm@11.25.0 -- pnpm install --prod --frozen-lockfile --ignore-scripts)
fi
(cd "$target" && "$node_path" --input-type=module -e 'await import("tuyapi"); await import("unpdf")')
chmod -R go-w "$target"
printf '%s\n' "$release" > "$target/RELEASE"
install -d -m 0755 /etc/heliopilot
if [[ ! -e /etc/heliopilot/controller.env ]]; then
  (umask 077; printf 'HELIOPILOT_HOST=0.0.0.0\nHELIOPILOT_PORT=4173\n' > /etc/heliopilot/controller.env)
fi
if "$desktop"; then
  install -Dm0644 "$bundle/heliopilot.desktop" /usr/share/applications/heliopilot.desktop
  install -Dm0644 "$target/dist/icon.svg" /usr/share/icons/hicolor/scalable/apps/heliopilot.svg
  if systemctl cat heliopilot-display.service >/dev/null 2>&1; then
    systemctl disable --now heliopilot-display.service
  fi
else
  install -m 0755 "$bundle/hdmi-status.sh" /usr/local/bin/heliopilot-status
  install -m 0644 "$bundle/heliopilot-display.service" /etc/systemd/system/heliopilot-display.service
fi
sed "s|@NODE@|$node_path|" "$bundle/heliopilot.service" > /etc/systemd/system/heliopilot.service
chmod 0644 /etc/systemd/system/heliopilot.service
ln -sTfn "$target" "$base/current"
systemctl daemon-reload
systemctl enable heliopilot.service
systemctl restart heliopilot.service
if ! "$desktop"; then
  systemctl enable heliopilot-display.service
  systemctl restart heliopilot-display.service
fi
systemctl is-active --quiet heliopilot.service
printf 'HelioPilot %s installed.\n' "$release"

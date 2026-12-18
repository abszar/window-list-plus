#!/usr/bin/env bash
# Installs Window List Plus for the current user, in place of GNOME's Window List:
#   - compiles the settings schema and symlinks this repo into ~/.local/share/gnome-shell/extensions/
#   - on first install, copies your Window List settings (grouping, monitors, workspaces)
#   - enables Window List Plus and disables the stock Window List, so the two bars never stack
# On X11, a brand-new extension is only picked up after a shell restart (Alt+F2, r, Enter).
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
uuid="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$repo/metadata.json")"
stock="window-list@gnome-shell-extensions.gcampax.github.com"
target="$HOME/.local/share/gnome-shell/extensions/$uuid"

glib-compile-schemas "$repo/schemas"

mkdir -p "$(dirname "$target")"
ln -sfn "$repo" "$target"
echo "linked $target -> $repo"

# Copy the stock settings once, so the bar keeps behaving as before
if [ ! -e "$repo/schemas/.settings-imported" ]; then
  for key in grouping-mode display-all-workspaces show-on-all-monitors; do
    value="$(gsettings get org.gnome.shell.extensions.window-list "$key" 2>/dev/null || true)"
    [ -n "$value" ] && GSETTINGS_SCHEMA_DIR="$repo/schemas" \
      gsettings set org.gnome.shell.extensions.window-list-plus "$key" "$value"
  done
  touch "$repo/schemas/.settings-imported"
  echo "copied Window List settings"
fi

python3 - "$uuid" "$stock" <<'PY'
import ast, subprocess, sys
uuid, stock = sys.argv[1], sys.argv[2]
def get(key):
    raw = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', key], text=True)
    return ast.literal_eval(raw.replace('@as ', ''))
def put(key, value):
    subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', key, str(value)])
enabled, disabled = get('enabled-extensions'), get('disabled-extensions')
put('enabled-extensions', [e for e in enabled if e != stock] + ([] if uuid in enabled else [uuid]))
put('disabled-extensions', [e for e in disabled if e != uuid] + ([] if stock in disabled else [stock]))
PY
echo "enabled $uuid, disabled $stock"
echo "restart GNOME Shell to load it (X11: Alt+F2, r, Enter; Wayland: log out and in)"

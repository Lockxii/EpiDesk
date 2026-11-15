#!/usr/bin/env bash
set -euo pipefail

# Test de démarrage graphique dans un conteneur Ubuntu 22.04 jetable.
# Ce test ne remplace pas une recette sur un bureau KDE/Kubuntu réel.
exe="${1:-/build-target/release/epidesk}"
test -x "$exe"
file "$exe"
if [[ "$exe" != *.AppImage ]]; then
  ldd "$exe"
  if ldd "$exe" | grep -q 'not found'; then
    echo 'Une bibliothèque partagée est manquante.' >&2
    exit 1
  fi
fi
test_home="$(mktemp -d /tmp/epidesk-smoke.XXXXXX)"
export HOME="$test_home"
export XDG_DATA_HOME="$test_home/data"
export XDG_CONFIG_HOME="$test_home/config"
export GDK_BACKEND=x11
export WEBKIT_DISABLE_DMABUF_RENDERER=1
export LIBGL_ALWAYS_SOFTWARE=1
export EPIDESK_TEST_EXE="$exe"
export EPIDESK_TEST_OUTPUT="${EPIDESK_TEST_OUTPUT:-/delivery}"
dbus-run-session -- xvfb-run -a -s '-screen 0 1440x1000x24' bash -c '
  set -euo pipefail
  "$EPIDESK_TEST_EXE" >"$EPIDESK_TEST_OUTPUT/linux-runtime.log" 2>&1 &
  app_pid=$!
  trap "kill $app_pid 2>/dev/null || true" EXIT
  window_id=""
  for attempt in $(seq 1 20); do
    kill -0 "$app_pid"
    window_id=$(xdotool search --onlyvisible --name "^EpiDesk$" 2>/dev/null | head -1 || true)
    if [ -n "$window_id" ]; then break; fi
    sleep 1
  done
  test -n "$window_id" || { echo "Fenêtre EpiDesk absente" >&2; exit 1; }
  sleep 5
  kill -0 "$app_pid"
  import -window "$window_id" "$EPIDESK_TEST_OUTPUT/Linux-preview.png"
  xdotool getwindowname "$window_id"
  echo "Fenêtre native démarrée et capture enregistrée."
'

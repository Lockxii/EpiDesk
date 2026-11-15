#!/usr/bin/env bash
set -euo pipefail

# Exécuter dans le conteneur Dockerfile.linux, après « npm run build » sur l’hôte.
cd /app
test -f dist/index.html || { echo 'Le frontend dist/ doit être compilé avant ce script.' >&2; exit 1; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/build-target}"
export APPIMAGE_EXTRACT_AND_RUN=1
export NO_STRIP=true
/opt/tauri/node_modules/.bin/tauri build --bundles deb,appimage --config '{"build":{"beforeBuildCommand":""}}'
mkdir -p /delivery
version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
cp "$CARGO_TARGET_DIR/release/bundle/deb/EpiDesk_${version}_amd64.deb" /delivery/
cp "$CARGO_TARGET_DIR/release/bundle/appimage/EpiDesk_${version}_amd64.AppImage" /delivery/
cp "$CARGO_TARGET_DIR/release/epidesk" /delivery/epidesk
printf '\nLinux packages copied to /delivery\n'

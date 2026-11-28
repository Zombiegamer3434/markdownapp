#!/usr/bin/env bash
# Fail fast, with a useful diagnostic, when the .app bundle is not on disk.
#
# Tauri 2 treats `--bundles dmg` as "DMG only": it builds the .app as internal
# staging for the disk image and deletes it once the DMG exists ("Cleaning
# .../bundle/macos/Whisper.app"). Asking for both bundles keeps the app:
#
#   npm run tauri build -- --target universal-apple-darwin --bundles app,dmg
#
# (or omit `--bundles` and let tauri.conf.json's `targets: ["app", "dmg"]` run).
# Everything after the build (codesign, stapler, notarization) points at this
# path, so a silent miss must not reach the signing work.
#
# Usage (local):
#   APP_BUNDLE=... bash scripts/release/require-app-bundle.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

APP="${APP_BUNDLE:-src-tauri/target/universal-apple-darwin/release/bundle/macos/Whisper.app}"
if [[ "$APP" != /* ]]; then
  APP="$ROOT/$APP"
fi

if [[ -d "$APP" ]]; then
  echo "App bundle: $APP"
  exit 0
fi

echo "::error::Expected app bundle not found at $APP"
echo "Resolved APP_BUNDLE: $APP"

BUNDLE_ROOT="$(dirname "$(dirname "$APP")")"
if [[ -d "$BUNDLE_ROOT" ]]; then
  echo "Contents of $BUNDLE_ROOT (depth 2):"
  find "$BUNDLE_ROOT" -maxdepth 2 -mindepth 1 -print | sort
else
  echo "No bundle directory at $BUNDLE_ROOT (the build produced no bundles at all)."
fi

cat <<'HINT'
The app bundle is missing because a DMG-only build discards it.
Tauri builds the .app as staging for a dmg-only request and deletes it when the
DMG is finished. Build the app bundle too:
  npm run tauri build -- --target universal-apple-darwin --bundles app,dmg
(or omit --bundles so tauri.conf.json's targets: ["app", "dmg"] apply).
Verification, signing and notarization all require the standalone .app.
HINT
exit 1

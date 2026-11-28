#!/usr/bin/env bash
# Verify the built Whisper.app: exists, signed, right identifier, and — when the
# secrets say this is a notarized build — Developer ID, hardened runtime,
# timestamp, Gatekeeper acceptance and a stapled ticket.
#
# Tauri already signed/notarized/stapled the .app during `tauri build` when
# Developer ID credentials are present; this script only inspects the result.
#
# Usage (local, ad-hoc build):
#   SIGNED=false APP_BUNDLE=... bash scripts/release/verify-app.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT"

APP="${APP_BUNDLE:-src-tauri/target/universal-apple-darwin/release/bundle/macos/Whisper.app}"
if [[ "$APP" != /* ]]; then
  APP="$ROOT/$APP"
fi
SIGNED="${SIGNED:-false}"

# Re-run the existence guard so local invocations fail with the same advice.
APP_BUNDLE="$APP" bash "$SCRIPT_DIR/require-app-bundle.sh"

LOG="$(mktemp -t whisper-codesign.XXXXXX)"
trap 'rm -f "$LOG"' EXIT

if ! codesign -dv --verbose=4 "$APP" > "$LOG" 2>&1; then
  cat "$LOG"
  echo "::error::$APP is not code signed. Run the build with APPLE_SIGNING_IDENTITY=- at minimum."
  exit 1
fi
cat "$LOG"

# Validates the seal and every nested item, not just the main binary.
codesign --verify --deep --strict --verbose=2 "$APP"

BUNDLE_ID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")
if [[ "$BUNDLE_ID" != "com.markdownapp.whisper" ]]; then
  echo "::error::Unexpected CFBundleIdentifier '$BUNDLE_ID' (expected com.markdownapp.whisper)."
  exit 1
fi

if grep -q 'Signature=adhoc' "$LOG"; then
  if [[ "$SIGNED" == 'true' ]]; then
    echo "::error::Secrets are configured but the app is only ad-hoc signed."
    exit 1
  fi
  echo "::notice::Ad-hoc signature is valid. macOS 15+ will still require System Settings > Privacy & Security > Open Anyway on first launch."
  # Document the expected Gatekeeper verdict instead of silently ignoring it.
  if spctl -a -vvv -t exec "$APP"; then
    echo "::warning::Gatekeeper accepted an ad-hoc build; expected a rejection on a stock runner."
  else
    echo "::notice::spctl rejected the ad-hoc build, as expected for an unnotarized app."
  fi
  exit 0
fi

if ! grep -q 'Authority=Developer ID Application' "$LOG"; then
  echo "::error::App is signed, but not with a Developer ID Application certificate."
  exit 1
fi
if [[ "$SIGNED" != 'true' ]]; then
  echo "::error::App is Developer ID signed but notarization credentials are missing; refusing to publish a build that Gatekeeper will block."
  exit 1
fi

grep -qE 'flags=0x[0-9a-f]+\([^)]*runtime' "$LOG" || {
  echo "::error::Hardened runtime flag is missing; notarization requires it."
  exit 1
}
grep -q '^Timestamp=' "$LOG" || {
  echo "::error::Secure timestamp is missing; notarization requires it (codesign --timestamp)."
  exit 1
}

spctl -a -vvv -t exec "$APP"
xcrun stapler validate "$APP"

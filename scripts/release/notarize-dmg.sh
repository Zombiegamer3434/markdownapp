#!/usr/bin/env bash
# Notarize and staple the DMG itself.
#
# Tauri notarizes and staples the .app during `tauri build` (when Developer ID
# credentials are set), but never submits the DMG. The DMG is the first thing
# Gatekeeper assesses after download and needs its own ticket and staple, so we
# submit it here — once, after `verify-app.sh` has validated the app's ticket.
#
# Usage: APPLE_ID=... APPLE_PASSWORD=... APPLE_TEAM_ID=... \
#   bash scripts/release/notarize-dmg.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

APP="${APP_BUNDLE:-src-tauri/target/universal-apple-darwin/release/bundle/macos/Whisper.app}"
if [[ "$APP" != /* ]]; then
  APP="$ROOT/$APP"
fi
DMG_DIR="${DMG_DIR:-src-tauri/target/universal-apple-darwin/release/bundle/dmg}"
if [[ "$DMG_DIR" != /* ]]; then
  DMG_DIR="$ROOT/$DMG_DIR"
fi

for name in APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::$name is required to notarize the DMG."
    exit 1
  fi
done

DMGS=("$DMG_DIR"/*.dmg)
DMG="${DMGS[0]}"
if [[ ! -f "$DMG" ]]; then
  echo "::error::No .dmg produced under $DMG_DIR"
  exit 1
fi

notary_submit() {
  local file="$1" out status id
  out=$(xcrun notarytool submit "$file" \
    --apple-id "$APPLE_ID" \
    --password "$APPLE_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" \
    --wait --timeout 30m --output-format json)
  printf '%s\n' "$out"

  status=$(printf '%s' "$out" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("status", ""))')
  id=$(printf '%s' "$out" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id", ""))')

  if [[ "$status" != 'Accepted' ]]; then
    echo "::error::Notarization of $file was not accepted (status: $status)"
    if [[ -n "$id" ]]; then
      xcrun notarytool log "$id" \
        --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" || true
    fi
    exit 1
  fi
}

# The app inside must already carry its own ticket (Tauri stapled it), otherwise
# an offline first launch cannot validate it.
xcrun stapler validate "$APP"

# The container must be Developer ID signed. An unsigned DMG is reported as
# "no usable signature" even when the app inside is notarized.
DMG_LOG=$(mktemp -t whisper-dmg-codesign.XXXXXX)
if ! codesign -dv --verbose=4 "$DMG" > "$DMG_LOG" 2>&1; then
  cat "$DMG_LOG"
  echo "::error::The DMG is not signed. Tauri should have signed it with the Developer ID."
  exit 1
fi
cat "$DMG_LOG"
grep -q 'Authority=Developer ID Application' "$DMG_LOG" || {
  echo "::error::The DMG is not signed with a Developer ID Application certificate."
  exit 1
}
codesign --verify --verbose=2 "$DMG"

notary_submit "$DMG"
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
spctl -a -vvv -t open --context context:primary-signature "$DMG"

# Verify the copy users actually get, not the pre-DMG staging dir.
MOUNT=$(mktemp -d)
trap 'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true; rmdir "$MOUNT" 2>/dev/null || true; rm -f "$DMG_LOG"' EXIT
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MOUNT" >/dev/null
xcrun stapler validate "$MOUNT/Whisper.app"
spctl -a -vvv -t exec "$MOUNT/Whisper.app"
hdiutil detach "$MOUNT" -quiet

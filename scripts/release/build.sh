#!/usr/bin/env bash
# Build the universal macOS app and DMG in one command.
#
# The release workflow passes every signing variable through a conditional
# expression, so the ad-hoc path yields present-but-empty values. Tauri treats
# those as real: `APPLE_CERTIFICATE=""` makes it try to import an empty
# certificate, and `APPLE_ID=""`/`APPLE_PASSWORD=""`/`APPLE_TEAM_ID=""` make it
# attempt notarization with empty credentials. Drop empty ones before invoking
# Tauri so "no secrets" really means no signing/notarization config.
#
# `--bundles app,dmg` is load-bearing: with `--bundles dmg` alone Tauri builds
# the .app only as staging for the disk image and then deletes it ("Cleaning
# .../bundle/macos/Whisper.app"), leaving nothing for codesign/stapler/notary.
#
# Usage:
#   [APPLE_SIGNING_IDENTITY=-] bash scripts/release/build.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

for name in \
  APPLE_CERTIFICATE \
  APPLE_CERTIFICATE_PASSWORD \
  APPLE_SIGNING_IDENTITY \
  APPLE_ID \
  APPLE_PASSWORD \
  APPLE_TEAM_ID \
  APPLE_API_KEY \
  APPLE_API_ISSUER \
  APPLE_API_KEY_PATH; do
  if [[ -z "${!name:-}" ]]; then
    unset "$name"
  fi
done

exec npm run tauri build -- --target universal-apple-darwin --bundles app,dmg

#!/usr/bin/env bash
# Copy the built DMG to the stable `out/Whisper.dmg` name used by the release
# upload and the cask job, after checking the image itself is intact.
#
# Usage: bash scripts/release/stage-dmg.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

DMG_DIR="${DMG_DIR:-src-tauri/target/universal-apple-darwin/release/bundle/dmg}"
if [[ "$DMG_DIR" != /* ]]; then
  DMG_DIR="$ROOT/$DMG_DIR"
fi

DMGS=("$DMG_DIR"/*.dmg)
DMG="${DMGS[0]}"
if [[ ! -f "$DMG" ]]; then
  echo "::error::No .dmg produced under $DMG_DIR"
  exit 1
fi

hdiutil verify "$DMG"

mkdir -p out
cp "$DMG" out/Whisper.dmg
ls -lh out

#!/usr/bin/env bash
#
# Fast local build for testing iterations.
#
# Differences from `npm run tauri build`:
#   - debug profile (no LTO / no opt-level="s" / incremental)
#   - host architecture only (no universal lipo)
#   - `app` bundle only by default (no DMG)
#   - skips `svelte-check` by overriding beforeBuildCommand
#
# The first run still compiles the Rust dependency tree (minutes). Later runs
# reuse the debug target and take seconds to tens of seconds.
#
# Usage:
#   scripts/dev-build.sh [--dmg] [--open] [--universal] [--check]
#
#   --dmg        also build a DMG (for Finder / Gatekeeper testing)
#   --open       open the built .app when done (macOS)
#   --universal  build both arches (roughly doubles compile time)
#   --check      run svelte-check first (off by default)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BUNDLES="app"
OPEN_APP=0
UNIVERSAL=0
RUN_CHECK=0

for arg in "$@"; do
  case "$arg" in
    --dmg) BUNDLES="app,dmg" ;;
    --open) OPEN_APP=1 ;;
    --universal) UNIVERSAL=1 ;;
    --check) RUN_CHECK=1 ;;
    -h|--help)
      sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "unknown option: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done

started=$(date +%s)
step_started=$started

step() {
  local now
  now=$(date +%s)
  printf '\n==> %s (%ss)\n' "$1" "$((now - step_started))"
  step_started=$now
}

if [ "$RUN_CHECK" = "1" ]; then
  step "svelte-check"
  npm run check
fi

# Vite only: the debug build does not need a type check on every iteration.
step "frontend bundle (vite)"
npm run build:frontend

step "tauri debug build ($BUNDLES$([ "$UNIVERSAL" = "1" ] && echo ", universal"))"
export CARGO_INCREMENTAL=1

args=(--debug --config src-tauri/tauri.dev.conf.json --bundles "$BUNDLES")
if [ "$UNIVERSAL" = "1" ]; then
  args+=(--target universal-apple-darwin)
fi
npm run tauri build -- "${args[@]}"

if [ "$UNIVERSAL" = "1" ]; then
  TARGET_DIR="$ROOT/src-tauri/target/universal-apple-darwin/debug"
else
  TARGET_DIR="$ROOT/src-tauri/target/debug"
fi

APP="$TARGET_DIR/bundle/macos/Whisper.app"
echo
if [ -d "$APP" ]; then
  echo "app: $APP"
  if [ "$OPEN_APP" = "1" ]; then
    if [ "$(uname -s)" = "Darwin" ]; then
      open "$APP"
    else
      echo "note: --open is macOS-only"
    fi
  fi
else
  echo "app bundle not found at $APP"
  find "$TARGET_DIR/bundle" -maxdepth 3 -type d -name "*.app" -print 2>/dev/null || true
fi

if [ "$BUNDLES" = "app,dmg" ]; then
  echo "dmg:"
  find "$TARGET_DIR/bundle/dmg" -maxdepth 1 -name "*.dmg" -print 2>/dev/null || true
fi

printf '\n total: %ss\n' "$(($(date +%s) - started))"

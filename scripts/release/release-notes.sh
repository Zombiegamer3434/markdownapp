#!/usr/bin/env bash
# Compose the GitHub release body. SIGNED says whether the DMG is notarized.
#
# Usage:
#   SIGNED=false bash scripts/release/release-notes.sh   # ad-hoc notes
#   SIGNED=true  bash scripts/release/release-notes.sh   # notarized notes
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

SIGNED="${SIGNED:-false}"
mkdir -p out

{
  echo "**Whisper** — a lightweight, Typora-like markdown editor with a smooth cursor."
  echo "Universal macOS build (Apple Silicon + Intel)."
  echo
  echo "### Install"
  echo
  echo "1. Download \`Whisper.dmg\` and open it."
  echo "2. Drag **Whisper** into **Applications**."
  if [[ "$SIGNED" == 'true' ]]; then
    echo "3. Double-click **Whisper**. macOS asks once whether to open an app downloaded from the internet — click **Open**."
    echo
    echo "This build is signed with a Developer ID and notarized by Apple, so no Privacy & Security detour is needed."
  else
    echo "3. Double-click **Whisper**. When macOS says it cannot verify the app, click **Done** (not **Move to Trash**)."
    echo "4. Open **System Settings → Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to Whisper. Confirm with **Open** and authenticate when macOS asks."
    echo
    echo "> **Right-click → Open does not bypass this on macOS 15 or later.** The only supported override is Settings → Privacy & Security → Open Anyway. The button appears for about an hour after a blocked launch."
    echo
    echo "This build is ad-hoc signed (not notarized with an Apple Developer ID), so macOS requires that one-time approval. Terminal users can instead run \`xattr -dr com.apple.quarantine /Applications/Whisper.app\` once after installing."
  fi
} > out/release-notes.md

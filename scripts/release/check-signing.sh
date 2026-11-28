#!/usr/bin/env bash
# Decide how this release is signed and publish the answer as `signed=true|false`.
#
# All six secrets must exist before a build is allowed to claim Developer ID
# signing. A half-configured repository falls back to ad-hoc rather than
# publishing an unnotarized build that Gatekeeper blocks.
#
# Usage (local):
#   bash scripts/release/check-signing.sh
# Prints `signed=...`; in Actions it appends to $GITHUB_OUTPUT instead.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

missing=()
for name in \
  APPLE_CERTIFICATE \
  APPLE_CERTIFICATE_PASSWORD \
  APPLE_SIGNING_IDENTITY \
  APPLE_ID \
  APPLE_PASSWORD \
  APPLE_TEAM_ID; do
  if [[ -z "${!name:-}" ]]; then
    missing+=("$name")
  fi
done

if [[ ${#missing[@]} -eq 0 ]]; then
  signed=true
  echo "Developer ID + notarization secrets present: building a notarized release."
else
  signed=false
  message="Notarization secrets missing (${missing[*]}). Building ad-hoc; users must approve the app in System Settings > Privacy & Security > Open Anyway."
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "::warning::$message"
  else
    echo "warning: $message"
  fi
fi

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "signed=$signed" >> "$GITHUB_OUTPUT"
else
  echo "signed=$signed"
fi

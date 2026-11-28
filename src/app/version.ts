/**
 * Version comparison for the update check.
 *
 * Kept free of Tauri imports so it can be unit-tested (and used by any UI that
 * only has the release strings). The update API itself lives in
 * `src/files/update.ts`.
 */

/**
 * Numeric core of a version, ignoring a leading `v`, build metadata and any
 * prerelease suffix (`0.4.0-beta.2` compares as `0.4.0`).
 */
function versionSegments(version: string): number[] {
  const core = version
    .trim()
    .replace(/^v/i, '')
    .split('+')[0]
    .split('-')[0];
  return core.split('.').map((part) => {
    const value = Number.parseInt(part, 10);
    return Number.isFinite(value) ? value : 0;
  });
}

/**
 * True only when `latest` has a strictly newer numeric core than `current`.
 * Missing segments count as zero, so `1.2` and `1.2.0` are equal.
 */
export function isNewer(current: string, latest: string): boolean {
  const a = versionSegments(current);
  const b = versionSegments(latest);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const before = a[i] ?? 0;
    const after = b[i] ?? 0;
    if (after > before) return true;
    if (after < before) return false;
  }
  return false;
}

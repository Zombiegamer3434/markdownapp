/**
 * In-app update API: latest GitHub release, Homebrew status and upgrade.
 *
 * The heavy lifting lives in Rust (`src-tauri/src/commands/update.rs`); this
 * module only types the responses and adds the version comparison the dialog
 * needs. `APP_VERSION` is the build-time fallback so browser dev (and the
 * headless checks) still have a current version without Tauri.
 */

import { version as packageVersion } from '../../package.json';

import { isTauri, tauriInvoke } from './invoke';

export interface ReleaseInfo {
  /** Tag name without the leading `v`. */
  version: string;
  /** Release page on GitHub. */
  url: string;
  /** Release body, already capped by the backend. */
  notes: string;
}

export interface HomebrewStatus {
  /** Absolute `brew` path, or null when Homebrew is missing. */
  brew: string | null;
  caskInstalled: boolean;
}

/** Version baked into this build; also the fallback outside Tauri. */
export const APP_VERSION: string = packageVersion;

/** One-time cask install, offered when Homebrew cannot upgrade this copy. */
export const HOMEBREW_INSTALL_COMMAND = [
  'brew tap Zombiegamer3434/markdownapp https://github.com/Zombiegamer3434/markdownapp',
  'brew install --cask Zombiegamer3434/markdownapp/whisper'
].join('\n');

export async function checkLatestRelease(): Promise<ReleaseInfo> {
  return tauriInvoke<ReleaseInfo>('check_latest_release');
}

export async function homebrewStatus(): Promise<HomebrewStatus> {
  return tauriInvoke<HomebrewStatus>('homebrew_status');
}

export async function homebrewUpgrade(): Promise<string> {
  return tauriInvoke<string>('homebrew_upgrade');
}

/** Wrap `getVersion()` so browser dev never has to reject. */
export async function resolveAppVersion(): Promise<string> {
  if (!isTauri()) return APP_VERSION;
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    return await getVersion();
  } catch {
    return APP_VERSION;
  }
}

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

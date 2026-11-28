/**
 * Destructive-action prompts.
 *
 * `window.confirm` blocks the whole webview and is unreliable in WKWebView, so
 * the packaged app must use the native dialog plugin. Browser dev keeps the
 * plain confirm so `npm run dev` and the headless checks still work.
 */

import { isTauri } from './invoke';

type ConfirmOverride = (message: string) => boolean | Promise<boolean>;

/**
 * Test seam. Headless checks cannot drive a native dialog, so the dev-only test
 * API installs a stub here; production callers never set it.
 */
let override: ConfirmOverride | null = null;

export function setConfirmOverride(fn: ConfirmOverride | null): void {
  override = fn;
}

/** Ask before throwing work away. Resolves to `false` if the user declines. */
export async function confirmDiscard(message: string): Promise<boolean> {
  if (override) return override(message);

  if (isTauri()) {
    try {
      const { confirm } = await import('@tauri-apps/plugin-dialog');
      return await confirm(message, { title: 'Whisper', kind: 'warning' });
    } catch (error) {
      // A broken plugin must not silently count as consent.
      console.error('native confirm failed', error);
    }
  }

  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm(message);
  }
  return false;
}

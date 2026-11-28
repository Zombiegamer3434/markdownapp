/**
 * Hand an external URL to the OS (Tauri) or a new browser tab.
 *
 * Lives in `src/files` so the editor extensions stay free of Tauri imports;
 * they receive this as a callback instead.
 */

import { isTauri } from './invoke';

function openInBrowser(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function openExternalUrl(url: string): void {
  if (!isTauri()) {
    openInBrowser(url);
    return;
  }

  // Dynamic import keeps the browser build free of the Tauri opener; mirrors
  // `src/files/dialogs.ts`.
  void import('@tauri-apps/plugin-opener')
    .then(({ openUrl }) => openUrl(url))
    .catch(() => openInBrowser(url));
}

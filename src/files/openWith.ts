/** OS "open with" / double-click integration. */

import { tauriInvoke, isTauri } from './invoke';

/** Path the OS asked us to open before the UI was ready (cold start). */
export async function takePendingFile(): Promise<string | null> {
  if (!isTauri()) return null;
  return tauriInvoke<string | null>('take_pending_file');
}

/** Fires when a file is double-clicked / opened with Whisper while it is running. */
export async function onOpenPath(handler: (path: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('open-path', (event) => handler(event.payload));
}

/** Read a known path (used by OS "open with" / double-click).
 *
 * Rejects with the backend's `FileError` (`{ kind, message }`); nothing is
 * wrapped here so the shell can tell a vanished file from an I/O failure.
 */
export async function readMarkdownFile(
  path: string
): Promise<{ contents: string; mtime: number }> {
  return tauriInvoke<{ contents: string; mtime: number }>('open_file', { path });
}

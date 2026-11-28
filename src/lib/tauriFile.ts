/** Tauri file helpers — safe to import in browser dev (no-ops when not in Tauri). */

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function openMarkdownFile(): Promise<{ path: string; contents: string } | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    multiple: false,
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }]
  });
  if (typeof picked !== 'string' || !picked) return null;
  const contents = await tauriInvoke<string>('open_file', { path: picked });
  return { path: picked, contents };
}

export async function saveMarkdownFile(
  currentPath: string | null,
  contents: string
): Promise<string | null> {
  if (!isTauri()) return null;
  let target = currentPath;
  if (!target) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const picked = await save({
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      defaultPath: 'Untitled.md'
    });
    if (!picked) return null;
    target = picked;
  }
  await tauriInvoke('save_file', { path: target, contents });
  return target;
}

export async function saveMarkdownFileAs(contents: string): Promise<string | null> {
  if (!isTauri()) return null;
  const { save } = await import('@tauri-apps/plugin-dialog');
  const picked = await save({
    filters: [{ name: 'Markdown', extensions: ['md'] }],
    defaultPath: 'Untitled.md'
  });
  if (!picked) return null;
  await tauriInvoke('save_file', { path: picked, contents });
  return picked;
}

export async function onMenuEvent(event: string, handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen(event, handler);
  return unlisten;
}

/** Path the OS asked us to open before the UI was ready (cold start). */
export async function takePendingFile(): Promise<string | null> {
  if (!isTauri()) return null;
  return tauriInvoke<string | null>('take_pending_file');
}

/** Fires when a file is double-clicked / opened with Bare while it is running. */
export async function onOpenPath(handler: (path: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('open-path', (event) => handler(event.payload));
}

/** Read a known path (used by OS "open with" / double-click). */
export async function readMarkdownFile(path: string): Promise<string> {
  return tauriInvoke<string>('open_file', { path });
}

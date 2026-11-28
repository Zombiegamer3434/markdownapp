/** Open / save / save-as dialogs. */

import { tauriInvoke, isTauri } from './invoke';

export async function openMarkdownFile(): Promise<{ path: string; contents: string } | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    multiple: false,
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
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

/** Ask for a destination path without writing anything yet. */
export async function pickSavePath(defaultPath = 'Untitled.md'): Promise<string | null> {
  if (!isTauri()) return null;
  const { save } = await import('@tauri-apps/plugin-dialog');
  const picked = await save({
    filters: [{ name: 'Markdown', extensions: ['md'] }],
    defaultPath
  });
  return typeof picked === 'string' && picked ? picked : null;
}

export async function saveMarkdownFileAs(contents: string): Promise<string | null> {
  const picked = await pickSavePath();
  if (!picked) return null;
  await tauriInvoke('save_file', { path: picked, contents });
  return picked;
}

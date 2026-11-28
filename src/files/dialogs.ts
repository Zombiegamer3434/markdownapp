/** Open / save / save-as dialogs. */

import { tauriInvoke, isTauri } from './invoke';

/** Text read from disk plus the mtime the next save must expect. */
export interface OpenedFile {
  path: string;
  contents: string;
  /** Milliseconds since the Unix epoch, as reported by the filesystem. */
  mtime: number;
}

interface DiskFile {
  contents: string;
  mtime: number;
}

/**
 * A failed backend file command, serialised by Rust `FileError`.
 *
 * Tauri rejects a failed `invoke` with this plain object (never an `Error`):
 * `{ kind: 'conflict', message }` when the disk moved under us (stale mtime,
 * vanished file, rename destination already taken) and `{ kind: 'io', ... }`
 * for any other failure. Callers must branch on `kind`, not on the message.
 */
export interface FileError {
  kind: 'conflict' | 'io';
  message: string;
}

/** Narrow an unknown rejection to the backend's structured error. */
export function isFileError(e: unknown): e is FileError {
  if (typeof e !== 'object' || e === null) return false;
  const candidate = e as { kind?: unknown; message?: unknown };
  return (
    (candidate.kind === 'conflict' || candidate.kind === 'io') &&
    typeof candidate.message === 'string'
  );
}

/** True when a rejection is a stale-disk conflict rather than an I/O failure. */
export function isConflictError(e: unknown): boolean {
  return isFileError(e) && e.kind === 'conflict';
}

/** Rejects with {@link FileError} when the backend cannot read the file. */
export async function openMarkdownFile(): Promise<OpenedFile | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    multiple: false,
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
  });
  if (typeof picked !== 'string' || !picked) return null;
  const file = await tauriInvoke<DiskFile>('open_file', { path: picked });
  return { path: picked, contents: file.contents, mtime: file.mtime };
}

/**
 * Write `contents` (already converted with `forDisk`) and return the new mtime.
 *
 * `expectedMtime` is `null` for a brand-new destination (save-as); otherwise
 * the backend refuses the write when the file changed on disk since it was
 * opened or last saved.
 *
 * Rejects with {@link FileError}: a conflict keeps the old contents on disk,
 * so the tab stays dirty and the caller can offer a re-read or save-as.
 */
export async function saveMarkdownFile(
  path: string,
  contents: string,
  expectedMtime: number | null
): Promise<number> {
  const saved = await tauriInvoke<{ mtime: number }>('save_file', {
    path,
    contents,
    expectedMtime
  });
  return saved.mtime;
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
  await saveMarkdownFile(picked, contents, null);
  return picked;
}

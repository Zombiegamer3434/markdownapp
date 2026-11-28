/** Same-folder renames of already-saved documents. */

import { isTauri, tauriInvoke } from './invoke';

export async function renameMarkdownFile(oldPath: string, newPath: string): Promise<void> {
  // Browser dev has no backend; the caller's store update still succeeds.
  if (!isTauri()) return;
  await tauriInvoke('rename_file', { oldPath, newPath });
}

/** Public file-system API used by the app shell. */

export { isTauri, tauriInvoke } from './invoke';
export { openExternalUrl } from './external';
export { installCloseGuard } from './window';
export { openMarkdownFile, pickSavePath, saveMarkdownFile, saveMarkdownFileAs } from './dialogs';
export { onMenuEvent } from './menu';
export { takePendingFile, onOpenPath, readMarkdownFile } from './openWith';

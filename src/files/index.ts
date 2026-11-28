/** Public file-system API used by the app shell. */

export { isTauri, tauriInvoke } from './invoke';
export { openMarkdownFile, saveMarkdownFile, saveMarkdownFileAs } from './dialogs';
export { onMenuEvent } from './menu';
export { takePendingFile, onOpenPath, readMarkdownFile } from './openWith';

/** Public file-system API used by the app shell. */

export { isTauri, tauriInvoke } from './invoke';
export { appVersion, quitApp, resolveImageSrc } from './app';
export { openExternalUrl } from './external';
export { installCloseGuard } from './window';
export { confirmDiscard, setConfirmOverride } from './confirm';
export {
  isConflictError,
  isFileError,
  openMarkdownFile,
  pickSavePath,
  saveMarkdownFile,
  saveMarkdownFileAs
} from './dialogs';
export type { FileError, OpenedFile } from './dialogs';
export { detectEol, forDisk, forEditor } from './eol';
export type { Eol } from './eol';
export { renameMarkdownFile } from './rename';
export { onMenuEvent } from './menu';
export { takePendingFile, onOpenPath, readMarkdownFile } from './openWith';
export {
  APP_VERSION,
  HOMEBREW_INSTALL_COMMAND,
  checkLatestRelease,
  homebrewStatus,
  homebrewUpgrade,
  isNewer,
  resolveAppVersion
} from './update';
export type { HomebrewStatus, ReleaseInfo } from './update';

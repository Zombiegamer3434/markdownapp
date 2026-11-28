/**
 * App-level OS access: quitting and turning local image paths into URLs the
 * webview can load. Kept here (not in the shell) so `App.svelte` never talks to
 * a Tauri module directly.
 */

import { convertFileSrc } from '@tauri-apps/api/core';

import { tauriInvoke } from './invoke';
import { resolveAppVersion } from './update';

/** End the app through the Rust command. */
export async function quitApp(): Promise<void> {
  await tauriInvoke('quit_app');
}

/** Version reported by the bundle, falling back to the build constant. */
export async function appVersion(): Promise<string> {
  return resolveAppVersion();
}

/**
 * Turn a markdown image src into something the webview can load.
 *
 * Absolute URLs and webview schemes pass through untouched. A relative path is
 * joined to the directory of `basePath` (the open document), because the
 * webview would otherwise resolve it against the dev server. `basePath === null`
 * means browser dev or an untitled tab: there is no file to resolve against, so
 * the raw src is kept.
 */
export function resolveImageSrc(src: string, basePath: string | null): string {
  if (!src) return src;
  if (/^(https?:|data:|blob:|asset:|file:)/i.test(src)) return src;
  if (!basePath) return src;
  const base = basePath.replace(/[\\/][^\\/]*$/, '');
  const joined = src.startsWith('/') ? src : `${base}/${src.replace(/^\.\//, '')}`;
  return convertFileSrc(joined);
}

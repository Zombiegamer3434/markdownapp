/** Shared app-shell state. */

import { derived, writable } from 'svelte/store';

/** Paths of documents open in the shell (single-document today). */
export const openFiles = writable<string[]>([]);
export const activePath = writable<string | null>(null);
export const dirty = writable(false);
/** Mirrors the persisted zoom factor so shell widgets can react to it. */
export const zoomLevel = writable(1);
/** Transient statusbar readout ("120%"); null while hidden. */
export const zoomHint = writable<string | null>(null);
export const sidebarVisible = writable(false);

/** Titlebar focus mode (dims every line except the active one). */
export const focusMode = writable(false);

/** Statusbar counters, fed by the editor's onChange handler. */
export const wordCount = writable(0);
export const charCount = writable(0);

export const docName = derived(activePath, ($activePath) =>
  $activePath ? $activePath.split(/[\\/]/).pop() : 'Untitled.md'
);

export const displayName = derived([docName, dirty], ([$docName, $dirty]) =>
  `${$docName ?? 'Untitled.md'}${$dirty ? ' •' : ''}`
);

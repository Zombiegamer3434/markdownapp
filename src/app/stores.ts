/** Shared app-shell state. */

import { derived, get, writable } from 'svelte/store';

import type { Eol } from '../files/eol';

/** One open document. The active doc is mirrored into the single EditorView. */
export interface Doc {
  /** Stable identity for the tab, independent of its index in `openDocs`. */
  id: number;
  path: string | null;
  name: string;
  content: string;
  dirty: boolean;
  /**
   * Disk mtime the last successful open/save saw (ms since epoch). Null for
   * untitled tabs and as the save-as expectation, where there is no baseline.
   */
  mtime: number | null;
  /** On-disk line ending; the in-memory `content` always uses `\n`. */
  eol: Eol;
  selection?: { anchor: number; head: number };
  scrollTop?: number;
}

/** Monotonic tab identity: closing a middle tab must not renumber the others. */
let nextDocId = 1;

/** Basename for a path, used as the tab label. */
export function fileName(path: string | null): string {
  return path?.split(/[\\/]/).pop() || 'Untitled.md';
}

/** Open documents, in tab order. `activeIndex` must stay inside this array. */
export const openDocs = writable<Doc[]>([]);
export const activeIndex = writable(0);

export const activeDoc = derived([openDocs, activeIndex], ([$docs, $active]) => $docs[$active]);

/** Paths of every open document that has been saved to disk. */
export const openFiles = derived(openDocs, ($docs) =>
  $docs.map((doc) => doc.path).filter((path): path is string => path !== null)
);

/* Compatibility exports: Titlebar reads these, and other shell widgets may too. */
export const activePath = derived(activeDoc, ($doc) => $doc?.path ?? null);
export const dirty = derived(activeDoc, ($doc) => $doc?.dirty ?? false);

/** Append a document and return its index (it does not become active). */
export function addDoc(input: {
  path?: string | null;
  name?: string;
  content: string;
  dirty?: boolean;
  mtime?: number | null;
  eol?: Eol;
  selection?: Doc['selection'];
  scrollTop?: number;
}): number {
  const doc: Doc = {
    id: nextDocId++,
    path: input.path ?? null,
    name: input.name ?? fileName(input.path ?? null),
    content: input.content,
    dirty: input.dirty ?? false,
    mtime: input.mtime ?? null,
    eol: input.eol ?? '\n',
    selection: input.selection,
    scrollTop: input.scrollTop
  };
  let index = 0;
  openDocs.update((docs) => {
    index = docs.length;
    return [...docs, doc];
  });
  return index;
}

/** Remove a tab, keeping `activeIndex` pointing at a sensible neighbour. */
export function closeDoc(index: number): void {
  const docs = get(openDocs);
  if (index < 0 || index >= docs.length) return;

  const remaining = docs.filter((_, i) => i !== index);
  openDocs.set(remaining);

  const current = get(activeIndex);
  if (current > index) activeIndex.set(current - 1);
  else if (current === index) activeIndex.set(Math.max(0, Math.min(index, remaining.length - 1)));
}

export function setActive(index: number): void {
  const length = get(openDocs).length;
  if (length === 0) {
    activeIndex.set(0);
    return;
  }
  activeIndex.set(Math.max(0, Math.min(index, length - 1)));
}

/** Merge a patch into one document. */
export function updateDoc(index: number, patch: Partial<Doc>): void {
  // The id is the tab's identity; a patch must never renumber it.
  openDocs.update((docs) =>
    docs.map((doc, i) => (i === index ? { ...doc, ...patch, id: doc.id } : doc))
  );
}

/** Index of an already-open path, or -1. */
export function findDocByPath(path: string): number {
  return get(openDocs).findIndex((doc) => doc.path === path);
}

/** Resolve a tab's stable id back to its current index, or -1 if it closed. */
export function findDocById(id: number): number {
  return get(openDocs).findIndex((doc) => doc.id === id);
}

export const docName = derived(activeDoc, ($doc) => $doc?.name ?? 'Untitled.md');

export const displayName = derived([docName, dirty], ([$docName, $dirty]) =>
  `${$docName ?? 'Untitled.md'}${$dirty ? ' •' : ''}`
);

/** Mirrors the persisted zoom factor so shell widgets can react to it. */
export const zoomLevel = writable(1);
/** Transient statusbar readout ("120%"); null while hidden. */
export const zoomHint = writable<string | null>(null);

/** Transient error/status line for failed saves or opens; null while hidden. */
export const statusMessage = writable<{ text: string; error: boolean } | null>(null);

export const sidebarVisible = writable(false);

/** Titlebar focus mode (dims every line except the active one). */
export const focusMode = writable(false);

/** Statusbar counters, fed by the editor's onChange handler. */
export const wordCount = writable(0);
export const charCount = writable(0);

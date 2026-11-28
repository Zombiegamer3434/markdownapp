/**
 * Document state machine: the tab list, autosave queue and the
 * open/save/save-as/rename/close/quit flows.
 *
 * Deliberately framework-free — no Svelte imports, no DOM. It reuses the
 * existing `stores.ts` writables and talks to the shell through `EditorHost`
 * and to the OS through `FileBackend`, so it can be unit-tested directly.
 */

import { isConflictError, isFileError } from '../files/dialogs';
import { detectEol, forDisk, forEditor, type Eol } from '../files/eol';
import type { FileBackend } from './fileBackend';
import {
  activeIndex,
  addDoc,
  closeDoc,
  fileName,
  findDocById,
  findDocByPath,
  openDocs,
  setActive,
  updateDoc
} from './stores';

/** Minimal store reader: avoids importing svelte/store into this module. */
interface Readable<T> {
  subscribe(run: (value: T) => void): () => void;
}

function read<T>(store: Readable<T>): T {
  let value: T | undefined;
  const unsubscribe = store.subscribe((next) => {
    value = next;
  });
  unsubscribe();
  return value as T;
}

/** The editor operations the state machine needs from the shell. */
export interface EditorHost {
  /** Remember caret and scroll for the tab currently in the view. */
  captureViewState(index: number): void;
  /** Swap the document inside the single EditorView. */
  loadActive(index: number): void;
  /** Put focus back in the editor (guarded by the caller when needed). */
  focus(): void;
  /** True while the tab strip's inline rename input owns focus. */
  isRenameInputFocused(): boolean;
}

export type RenameFile = (oldPath: string, newPath: string) => Promise<void>;

export interface DocumentsOptions {
  backend: FileBackend;
  editor: EditorHost;
  /** Statusbar notice; the shell owns the auto-hide timer. */
  notify(text: string, error?: boolean): void;
  /** Autosave debounce; tests shorten it. Defaults to 800ms. */
  autosaveDelay?: number;
}

export interface DocumentsApi {
  hasUnsaveable(): boolean;
  flushAutosave(): Promise<boolean>;
  /** Arm the debounce after a keystroke. */
  scheduleAutosave(): void;
  selectTab(index: number): Promise<void>;
  cycleTab(delta: number): Promise<void>;
  newTab(): Promise<void>;
  openViaDialog(): Promise<void>;
  openPath(path: string): Promise<void>;
  saveActive(): Promise<void>;
  saveAsActive(): Promise<void>;
  renameTab(index: number, typedName: string): Promise<void>;
  closeTab(index: number): Promise<void>;
  quit(): Promise<void>;
  /** DEV test seam: add a document and make it active, returning its index. */
  openDocForTest(name: string, content: string, path?: string | null): Promise<number>;
  /** DEV test seam for the disk rename; null restores the backend. */
  setRenameFile(fn: RenameFile | null): void;
  dispose(): void;
}

/**
 * Text for any failed call.
 *
 * The backend rejects with its serialised `FileError` object
 * (`{ kind, message }`), not an `Error`, so read `message` first; plain strings
 * still arrive from the OS dialogs and other JS throws.
 */
function errorText(e: unknown): string {
  if (isFileError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : String(e);
}

/** Statusbar line for a failed write; conflicts get the canonical wording. */
function saveError(name: string, e: unknown): string {
  return isConflictError(e)
    ? `Could not save ${name}: the file changed on disk`
    : `Could not save ${name}: ${errorText(e)}`;
}

/** Swap the basename of a path while keeping its folder and separator style. */
function replaceFileName(path: string, name: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut >= 0 ? `${path.slice(0, cut + 1)}${name}` : name;
}

/** Tabs always represent markdown; a bare name gets the canonical suffix. */
function withMarkdownExtension(name: string): string {
  return /\.(md|markdown)$/i.test(name) ? name : `${name}.md`;
}

export function createDocuments(options: DocumentsOptions): DocumentsApi {
  const { backend, editor, notify } = options;
  const autosaveDelay = options.autosaveDelay ?? 800;

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves to whether the disk write succeeded; null while idle. */
  let saveInFlight: Promise<boolean> | null = null;
  let saveQueued = false;
  /** Set once disposed so late async work cannot re-arm. */
  let disposed = false;
  /** Serialises tab operations so two rapid switches cannot interleave. */
  let tabQueue: Promise<void> = Promise.resolve();
  /**
   * Tabs whose autosave hit an external edit. Further debounce ticks are
   * skipped (the tab stays dirty) until an explicit save succeeds, so we do
   * not spam the same conflict at the user on every keystroke.
   */
  const autosaveBlocked = new Set<number>();

  /** Disk rename seam; DEV tests replace it because browser dev has no Tauri. */
  let renameFileImpl: RenameFile = (oldPath, newPath) => backend.rename(oldPath, newPath);

  /** Run a tab mutation after the previous one settles, success or failure. */
  function serialise(task: () => Promise<void>): Promise<void> {
    const run = tabQueue.then(task, task);
    tabQueue = run.catch(() => undefined);
    return run;
  }

  async function enqueueTab(task: () => Promise<void>): Promise<void> {
    if (disposed) return;
    try {
      await serialise(task);
    } catch (e) {
      console.error('tab operation failed', e);
      notify('Could not update the open tabs', true);
    }
  }

  /** Save the active tab, but only when it has a path and a live backend. */
  async function persistActive(): Promise<boolean> {
    const index = read(activeIndex);
    const doc = read(openDocs)[index];
    if (!doc?.path || !backend.available) return true;
    // A conflict is only re-attempted by an explicit save, never by the timer.
    if (autosaveBlocked.has(doc.id)) return false;

    const path = doc.path;
    const text = doc.content;
    try {
      const { mtime } = await backend.save(path, forDisk(text, doc.eol), doc.mtime);
      autosaveBlocked.delete(doc.id);
      // The user may have kept typing (or switched) while the write was in
      // flight. Never overwrite newer store content with the stale snapshot;
      // only clear the dirty flag when it still matches what hit the disk.
      const at = findDocById(doc.id);
      const current = at >= 0 ? read(openDocs)[at] : undefined;
      if (current?.path === path) {
        // The write succeeded, so its new mtime is authoritative even if the
        // buffer moved on; only the dirty flag depends on the snapshot.
        updateDoc(at, { mtime, dirty: current.content !== text });
      }
      return true;
    } catch (e) {
      console.error('autosave failed', e);
      const blocked = isConflictError(e);
      if (blocked) autosaveBlocked.add(doc.id);
      notify(saveError(fileName(path), e), true);
      return false;
    }
  }

  function queueSave(): void {
    if (saveInFlight) {
      saveQueued = true;
      return;
    }
    saveInFlight = persistActive().finally(() => {
      saveInFlight = null;
      if (saveQueued) {
        saveQueued = false;
        queueSave();
      }
    });
  }

  function scheduleAutosave(): void {
    const doc = read(openDocs)[read(activeIndex)];
    if (!doc?.path || !backend.available || autosaveBlocked.has(doc.id)) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      queueSave();
    }, autosaveDelay);
  }

  function clearSaveTimer(): void {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }

  /**
   * Flush a pending debounce (and any in-flight write) before leaving a tab.
   * Resolves to `false` if any write failed, so callers can refuse to discard
   * work on a reload or a close.
   */
  async function flushAutosave(): Promise<boolean> {
    let ok = true;
    // Edits during a write schedule another debounce, so re-check after every
    // await instead of draining only the queue that existed on entry.
    while (saveTimer || saveInFlight) {
      if (saveTimer) {
        clearSaveTimer();
        queueSave();
      }
      const pending = saveInFlight;
      if (!pending) break;
      ok = (await pending.catch(() => false)) && ok;
    }
    // Anything still dirty after the queue drained has a path but never made
    // it to disk (a failed write, or no Tauri backend), so it must not be
    // treated as safely saved just because it has a path.
    if (ok && read(openDocs).some((doc) => doc.dirty && doc.path !== null)) ok = false;
    return ok;
  }

  function hasUnsaveable(): boolean {
    return read(openDocs).some((doc) => doc.dirty && doc.path === null);
  }

  async function selectTab(index: number): Promise<void> {
    const id = read(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at >= 0) await switchTab(at);
    });
  }

  /** True while the inline tab rename owns focus; the editor must not steal it. */
  function renameInputFocused(): boolean {
    return editor.isRenameInputFocused();
  }

  async function switchTab(index: number): Promise<void> {
    if (index < 0 || index >= read(openDocs).length) return;
    const current = read(activeIndex);
    if (index === current) {
      if (!renameInputFocused()) editor.focus();
      return;
    }

    editor.captureViewState(current);
    await flushAutosave();
    // Re-resolve after the await: another queued operation cannot run here,
    // but a closed tab would otherwise leave a dangling index.
    if (index >= read(openDocs).length) return;
    setActive(index);
    editor.loadActive(index);
    // A double-click activates and then opens the rename editor; a slow flush
    // must not finish by yanking focus out of the just-opened input.
    if (!renameInputFocused()) editor.focus();
  }

  async function cycleTab(delta: number): Promise<void> {
    const total = read(openDocs).length;
    if (total < 2) return;
    const next = (read(activeIndex) + delta + total) % total;
    await selectTab(next);
  }

  /**
   * Blank document in a new tab. The welcome text belongs to the launch tab
   * only: a requested new tab must start empty so Cmd+S can save it as-is.
   * The pristine-Untitled reuse in `openDocument` is deliberately not used
   * here: asking for a new tab must never replace the buffer already open.
   */
  async function newTab(): Promise<void> {
    await enqueueTab(async () => {
      const index = addDoc({
        path: null,
        name: 'Untitled.md',
        content: '',
        dirty: false
      });
      await switchTab(index);
    });
  }

  async function openViaDialog(): Promise<void> {
    await enqueueTab(async () => {
      try {
        const res = await backend.openDialog();
        if (!res) return;
        await openDocument(res.path, res.contents, res.mtime, res.eol);
      } catch (e) {
        console.error('open dialog failed', e);
        notify('Could not open the document', true);
      }
    });
  }

  /**
   * Open into an existing tab, or reuse a pristine Untitled tab.
   * Must run inside the tab queue; it switches directly instead of enqueuing.
   */
  async function openDocument(
    path: string,
    contents: string,
    mtime: number | null,
    eolOverride?: Eol
  ): Promise<void> {
    const existing = findDocByPath(path);
    if (existing >= 0) {
      await switchTab(existing);
      return;
    }

    const name = fileName(path);
    const eol = eolOverride ?? detectEol(contents);
    // Keep the buffer (and the store) in CodeMirror's LF form; `forDisk`
    // restores CRLF only on the way out.
    const text = forEditor(contents);
    const pristine = read(openDocs).findIndex((doc) => doc.path === null && !doc.dirty);

    if (pristine >= 0) {
      const wasActive = pristine === read(activeIndex);
      if (!wasActive) {
        editor.captureViewState(read(activeIndex));
        await flushAutosave();
        setActive(pristine);
      }
      updateDoc(pristine, {
        path,
        name,
        content: text,
        dirty: false,
        mtime,
        eol,
        selection: { anchor: 0, head: 0 },
        scrollTop: 0
      });
      editor.loadActive(pristine);
      editor.focus();
      return;
    }

    const index = addDoc({ path, name, content: text, dirty: false, mtime, eol });
    await switchTab(index);
    editor.focus();
  }

  async function openPath(path: string): Promise<void> {
    await enqueueTab(async () => {
      const existing = findDocByPath(path);
      if (existing >= 0) {
        await switchTab(existing);
        return;
      }
      try {
        const file = await backend.read(path);
        await openDocument(path, file.contents, file.mtime);
      } catch (e) {
        console.error('failed to open', path, e);
        notify(`Could not open ${fileName(path)}`, true);
      }
    });
  }

  /**
   * Record a successful write. The text that hit the disk may be older than
   * what is in the store if the user typed during the dialog/write, so keep
   * the newer content and leave the tab dirty in that case.
   */
  function markSaved(id: number, path: string, text: string, mtime: number): void {
    const at = findDocById(id);
    if (at < 0) return;
    const current = read(openDocs)[at];
    const changed = current ? current.content !== text : false;
    updateDoc(at, { path, name: fileName(path), dirty: changed, mtime });
    if (changed && read(activeIndex) === at) scheduleAutosave();
  }

  /** Ask for a destination, refuse a duplicate path, then write the document. */
  async function saveAsDoc(id: number): Promise<void> {
    const initial = findDocById(id);
    if (initial < 0) return;
    const next = await backend.pickSavePath(read(openDocs)[initial]?.name ?? 'Untitled.md');
    if (!next) return;

    const at = findDocById(id);
    if (at < 0) return;

    // Two tabs on one path would silently fork the file; refuse before writing.
    const clash = findDocByPath(next);
    if (clash >= 0 && clash !== at) {
      notify(`${fileName(next)} is already open in another tab`, true);
      return;
    }

    const doc = read(openDocs)[at];
    const text = doc.content;
    // The dialog already confirmed any overwrite, and this tab has no baseline
    // for the destination, so there is no mtime expectation to enforce.
    const { mtime } = await backend.save(next, forDisk(text, doc.eol), null);
    autosaveBlocked.delete(id);
    markSaved(id, next, text, mtime);
  }

  /**
   * Inline tab rename. Untitled tabs only change their label; saved files are
   * renamed on disk in the same folder. The caller has already trimmed input.
   */
  async function renameTab(index: number, typedName: string): Promise<void> {
    const id = read(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at < 0) return;
      const doc = read(openDocs)[at];

      const requested = typedName.trim();
      if (!requested) return;
      // Renames stay in the same folder; a separator would silently move it.
      if (/[\\/]/.test(requested)) {
        notify('Names cannot contain "/" or "\\"', true);
        return;
      }

      const name = withMarkdownExtension(requested);
      if (name === doc.name) return;

      if (!doc.path) {
        // Two untitled tabs may legitimately share a name, but renaming onto
        // one is ambiguous for later saves, so refuse it.
        const clash = read(openDocs).some((other, i) => i !== at && other.name === name);
        if (clash) {
          notify(`${name} is already open in another tab`, true);
          return;
        }
        updateDoc(at, { name });
        return;
      }

      const path = replaceFileName(doc.path, name);
      if (findDocByPath(path) >= 0) {
        notify(`${name} is already open in another tab`, true);
        return;
      }

      // Only the active buffer can have an unsettled autosave; flush it before
      // moving the file so no debounced write lands on the old path afterwards.
      if (read(activeIndex) === at) await flushAutosave();

      // Flushing can await disk I/O; resolve the tab again before using it.
      const current = findDocById(id);
      if (current < 0) return;
      const oldPath = read(openDocs)[current].path;
      if (!oldPath) return;

      try {
        await renameFileImpl(oldPath, path);
      } catch (e) {
        console.error('rename failed', e);
        notify(`Could not rename ${doc.name}: ${errorText(e)}`, true);
        return;
      }
      updateDoc(current, { path, name });
    });
  }

  async function saveActive(): Promise<void> {
    const index = read(activeIndex);
    const doc = read(openDocs)[index];
    if (!doc) return;
    clearSaveTimer();
    if (!backend.available) return;

    try {
      // Let any debounced/in-flight autosave finish first so two writes cannot
      // race to the same path out of order.
      await flushAutosave();
      // Resolve again: the flush may have changed the path (or closed the tab).
      const at = findDocById(doc.id);
      if (at < 0) return;
      const current = read(openDocs)[at];
      if (!current.path) {
        await saveAsDoc(doc.id);
        return;
      }
      const path = current.path;
      const text = current.content;
      const { mtime } = await backend.save(path, forDisk(text, current.eol), current.mtime);
      autosaveBlocked.delete(doc.id);
      markSaved(doc.id, path, text, mtime);
    } catch (e) {
      console.error('save failed', e);
      notify(saveError(doc.name, e), true);
    }
  }

  async function saveAsActive(): Promise<void> {
    const index = read(activeIndex);
    const doc = read(openDocs)[index];
    if (!doc) return;
    clearSaveTimer();
    if (!backend.available) return;

    try {
      await saveAsDoc(doc.id);
    } catch (e) {
      console.error('save-as failed', e);
      notify('Could not save the document', true);
    }
  }

  async function closeTab(index: number): Promise<void> {
    const id = read(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at >= 0) await closeTabNow(at);
    });
  }

  async function closeTabNow(index: number): Promise<void> {
    const docs = read(openDocs);
    if (index < 0 || index >= docs.length) return;

    const previousActive = read(activeIndex);
    if (index === previousActive) {
      editor.captureViewState(index);
      await flushAutosave();
    }

    // Re-resolve: flushing can await a disk write.
    const at = read(openDocs).findIndex((doc) => doc.id === docs[index]?.id);
    if (at < 0) return;
    const doc = read(openDocs)[at];
    if (doc?.dirty) {
      // The flush above clears `dirty` for files that wrote successfully, so a
      // prompt here means work exists that could not be autosaved (an untitled
      // tab, or a failed write). Native dialog in the app; confirm in dev.
      const proceed = await backend.confirmDiscard(
        `"${doc.name}" has unsaved changes. Close without saving?`
      );
      if (!proceed) return;
    }

    closeDoc(at);
    const remaining = read(openDocs);

    if (remaining.length === 0) {
      // Same rule as an explicit new tab: the welcome text is launch-only.
      const fresh = addDoc({ path: null, name: 'Untitled.md', content: '' });
      setActive(fresh);
      editor.loadActive(fresh);
      return;
    }

    if (at === previousActive) {
      editor.loadActive(read(activeIndex));
    }
  }

  /**
   * Quit through the backend. The close guard only covers the window button;
   * Cmd+Q arrives as `menu-quit` and the OS quit path as `quit-requested`, so
   * both run this same flush-and-confirm logic before `quit_app` ends the app.
   */
  async function quit(): Promise<void> {
    let flushed = true;
    try {
      flushed = await flushAutosave();
    } catch (e) {
      // A throwing flush must not turn into an unguarded quit.
      console.error('quit flush failed', e);
      flushed = false;
    }
    const unsaved = !flushed || hasUnsaveable();
    if (unsaved) {
      const proceed = await backend.confirmDiscard(
        'This document has unsaved changes. Quit without saving?'
      );
      if (!proceed) return;
    }
    // Browser dev has no app to quit; the flush above is all it needs.
    if (!backend.available) return;
    try {
      await backend.quit();
    } catch (e) {
      console.error('quit failed', e);
      notify('Could not quit the app', true);
    }
  }

  async function openDocForTest(
    name: string,
    content: string,
    path: string | null = null
  ): Promise<number> {
    let index = -1;
    await enqueueTab(async () => {
      index = addDoc({
        path,
        name,
        content: forEditor(content),
        dirty: false,
        eol: detectEol(content)
      });
      await switchTab(index);
    });
    return index;
  }

  function setRenameFile(fn: RenameFile | null): void {
    renameFileImpl = fn ?? ((oldPath, newPath) => backend.rename(oldPath, newPath));
  }

  function dispose(): void {
    disposed = true;
    clearSaveTimer();
  }

  return {
    hasUnsaveable,
    flushAutosave,
    scheduleAutosave,
    selectTab,
    cycleTab,
    newTab,
    openViaDialog,
    openPath,
    saveActive,
    saveAsActive,
    renameTab,
    closeTab,
    quit,
    openDocForTest,
    setRenameFile,
    dispose
  };
}

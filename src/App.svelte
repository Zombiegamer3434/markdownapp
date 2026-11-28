<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import {
    createEditor,
    defaultContent,
    findNextMatch,
    findPreviousMatch,
    formatBold,
    formatCode,
    formatHeading,
    formatItalic,
    formatLink,
    formatStrike,
    openFind
  } from './lib/editor';
  import {
    openMarkdownFile,
    pickSavePath,
    saveMarkdownFile,
    onMenuEvent,
    takePendingFile,
    onOpenPath,
    openExternalUrl,
    readMarkdownFile,
    renameMarkdownFile,
    installCloseGuard,
    tauriInvoke,
    isTauri,
    confirmDiscard,
    setConfirmOverride,
    detectEol,
    forDisk,
    forEditor,
    APP_VERSION,
    checkLatestRelease,
    homebrewStatus,
    homebrewUpgrade,
    isNewer,
    resolveAppVersion,
    type HomebrewStatus,
    type ReleaseInfo
  } from './files';
  import { convertFileSrc } from '@tauri-apps/api/core';
  import type { EditorView } from '@codemirror/view';
  import {
    Compartment,
    EditorSelection,
    EditorState,
    StateEffect,
    Transaction
  } from '@codemirror/state';
  import { history, historyField } from '@codemirror/commands';
  import Titlebar from './app/Titlebar.svelte';
  import Tabs from './app/Tabs.svelte';
  import Statusbar from './app/Statusbar.svelte';
  import Settings from './app/Settings.svelte';
  import UpdateDialog from './app/UpdateDialog.svelte';
  import {
    activeIndex,
    activePath,
    addDoc,
    charCount,
    closeDoc,
    displayName,
    fileName,
    findDocById,
    findDocByPath,
    focusMode,
    openDocs,
    setActive,
    updateDoc,
    wordCount,
    zoomHint,
    zoomLevel,
    statusMessage,
    type Doc
  } from './app/stores';
  import { get as getSettings, subscribe as subscribeSettings, type UiSettings } from './settings/store';
  import { applyZoom, handleZoomWheel, resetZoom, zoomIn, zoomOut } from './settings/zoom';
  import { applyFonts } from './settings/fonts';
  import { applyMeasure } from './settings/measure';
  import {
    installShortcuts,
    type ShortcutAction,
    type ShortcutHandlers
  } from './app/shortcuts';

  interface TabsTestApi {
    openDoc(name: string, content: string, path?: string | null): Promise<number>;
    selectTab(index: number): Promise<void>;
    closeTab(index: number): Promise<void>;
    /** True while a dirty tab has no path, i.e. quitting would lose work. */
    hasUnsaveable(): boolean;
    /** Text currently inside the single EditorView, not the store copy. */
    editorText(): string;
    state(): { activeIndex: number; docs: Doc[] };
    /** Stub the destructive-action prompt; there is no native dialog headless. */
    setConfirm(fn: ((message: string) => boolean) | null): void;
    /** Rename through the same path the inline tab editor uses. */
    renameTab(index: number, name: string): Promise<void>;
    /** Stub the disk rename so tests can observe old/new paths without Tauri. */
    setRenameFile(fn: ((oldPath: string, newPath: string) => Promise<void>) | null): void;
    /** Run the quit path (flush + prompt) without a native backend. */
    quit(): Promise<void>;
    /** Run the menu's check-for-updates flow against the current seams. */
    checkUpdates(): Promise<void>;
    /** Stub the release feed; a string is treated as a backend error. */
    setUpdateResult(result: ReleaseInfo | string): void;
    /** Stub `homebrew_status`. */
    setBrewStatus(status: HomebrewStatus): void;
    /** Stub the detached upgrade (tests must never spawn brew). */
    setUpgrade(fn: (() => Promise<unknown>) | null): void;
    /** Pure semver comparison, for direct unit checks in the page. */
    isNewer(current: string, latest: string): boolean;
    updateState(): {
      open: boolean;
      version: string | null;
      caskInstalled: boolean;
      upgrading: boolean;
      current: string;
    };
  }

  type TestWindow = Window & { __whisperTabs?: TabsTestApi };

  const GITHUB_URL = 'https://github.com/Zombiegamer3434/markdownapp';
  const MARKDOWN_REFERENCE_URL = 'https://markdownguide.org/basic-syntax/';

  /** Native-menu actions whose chords CodeMirror already owns. */
  type MenuOnlyAction =
    | 'heading-1'
    | 'heading-2'
    | 'heading-3'
    | 'heading-4'
    | 'heading-5'
    | 'heading-6'
    | 'paragraph'
    | 'bold'
    | 'italic'
    | 'strike'
    | 'code'
    | 'link'
    | 'focus'
    | 'github'
    | 'markdown-help'
    | 'check-updates';

  type MenuAction = ShortcutAction | MenuOnlyAction;

  function testWindow(): TestWindow {
    return window as TestWindow;
  }

  // A throwaway state gives us an empty history value without touching the
  // editor's private field class. Swapping tabs re-initialises the field with
  // it, which is how the single view gets a clean undo stack per document.
  const emptyHistory = EditorState.create({ extensions: [history()] }).field(historyField);
  const historyReset = new Compartment();

  let editorEl: HTMLDivElement;
  let editorWrap: HTMLElement;
  let view: EditorView | undefined;
  let inTauri = false;
  let unlistens: Array<() => void> = [];
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves to whether the disk write succeeded; null while idle. */
  let saveInFlight: Promise<boolean> | null = null;
  let saveQueued = false;
  let zoomHintTimer: ReturnType<typeof setTimeout> | undefined;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressChange = false;
  let historyResetAttached = false;
  /** Settings panel visibility; the panel owns its own Escape/close button. */
  let settingsOpen = false;
  /** Check-for-updates dialog visibility and its fetched state. */
  let updateOpen = false;
  let updateRelease: ReleaseInfo | null = null;
  let updateBrew: HomebrewStatus | null = null;
  let updateUpgrading = false;
  let updateError: string | null = null;
  /** Current build version; refreshed from `getVersion()` once Tauri answers. */
  let appVersion = APP_VERSION;
  /**
   * Backend seams. Tests replace these in DEV so a check never hits the
   * network and an upgrade never spawns Homebrew.
   */
  let checkReleaseImpl: () => Promise<ReleaseInfo> = checkLatestRelease;
  let brewStatusImpl: () => Promise<HomebrewStatus> = homebrewStatus;
  let upgradeImpl: () => Promise<unknown> = homebrewUpgrade;
  /**
   * Tabs whose autosave hit an external edit. Further debounce ticks are
   * skipped (the tab stays dirty) until an explicit save succeeds, so we do
   * not spam the same conflict at the user on every keystroke.
   */
  const autosaveBlocked = new Set<number>();
  /** Set once the component is torn down so late async work cannot re-arm. */
  let disposed = false;
  /** Serialises tab operations so two rapid switches cannot interleave. */
  let tabQueue: Promise<void> = Promise.resolve();

  $: if (typeof document !== 'undefined') document.title = $displayName;

  /** Statusbar notice; `error` tints it. Auto-hides after 4s. */
  function notify(text: string, error = false): void {
    if (disposed) return;
    statusMessage.set({ text, error });
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => statusMessage.set(null), 4000);
  }

  /** Tauri rejects with the backend's string; normalise both failure shapes. */
  function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  /** Statusbar line for a failed write; conflicts get the canonical wording. */
  function saveError(name: string, e: unknown): string {
    const reason = errorText(e);
    return reason.startsWith('file changed on disk')
      ? `Could not save ${name}: the file changed on disk`
      : `Could not save ${name}: ${reason}`;
  }

  /** Run a tab mutation after the previous one settles, success or failure. */
  function serialise(task: () => Promise<void>): Promise<void> {
    const run = tabQueue.then(task, task);
    tabQueue = run.catch(() => undefined);
    return run;
  }

  function count(text: string): void {
    charCount.set(text.length);
    const trimmed = text.trim();
    wordCount.set(trimmed ? trimmed.split(/\s+/).length : 0);
  }

  function getText(): string {
    return view?.state.doc.toString() ?? '';
  }

  /** Turn a markdown image src into something the webview can load. */
  function resolveImage(src: string): string {
    if (!src) return src;
    if (/^(https?:|data:|blob:|asset:|file:)/i.test(src)) return src;
    const path = $activePath;
    if (!inTauri || !path) return src;
    const base = path.replace(/[\\/][^\\/]*$/, '');
    const joined = src.startsWith('/') ? src : `${base}/${src.replace(/^\.\//, '')}`;
    return convertFileSrc(joined);
  }

  /** Save the active tab, but only when it has a path and we are in Tauri. */
  async function persistActive(): Promise<boolean> {
    const index = get(activeIndex);
    const doc = get(openDocs)[index];
    if (!doc?.path || !inTauri) return true;
    // A conflict is only re-attempted by an explicit save, never by the timer.
    if (autosaveBlocked.has(doc.id)) return false;

    const path = doc.path;
    const text = doc.content;
    try {
      const mtime = await saveMarkdownFile(path, forDisk(text, doc.eol), doc.mtime);
      autosaveBlocked.delete(doc.id);
      // The user may have kept typing (or switched) while the write was in
      // flight. Never overwrite newer store content with the stale snapshot;
      // only clear the dirty flag when it still matches what hit the disk.
      const at = findDocById(doc.id);
      const current = at >= 0 ? get(openDocs)[at] : undefined;
      if (current?.path === path) {
        // The write succeeded, so its new mtime is authoritative even if the
        // buffer moved on; only the dirty flag depends on the snapshot.
        updateDoc(at, { mtime, dirty: current.content !== text });
      }
      return true;
    } catch (e) {
      console.error('autosave failed', e);
      const blocked = errorText(e).startsWith('file changed on disk');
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
    const doc = get(openDocs)[get(activeIndex)];
    if (!doc?.path || !inTauri || autosaveBlocked.has(doc.id)) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      queueSave();
    }, 800);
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
    if (ok && get(openDocs).some((doc) => doc.dirty && doc.path !== null)) ok = false;
    return ok;
  }

  /** Remember caret and scroll for the tab currently in the view. */
  function captureViewState(index: number): void {
    if (!view || index < 0 || index >= get(openDocs).length) return;
    const range = view.state.selection.main;
    updateDoc(index, {
      selection: { anchor: range.anchor, head: range.head },
      scrollTop: editorWrap?.scrollTop ?? 0
    });
  }

  /**
   * Swap the document inside the one EditorView. The view itself is never
   * recreated; only its state (doc, selection, history) changes.
   */
  function loadActive(index: number): void {
    const doc = get(openDocs)[index];
    if (!view || !doc) return;

    const length = doc.content.length;
    const anchor = Math.max(0, Math.min(doc.selection?.anchor ?? 0, length));
    const head = Math.max(0, Math.min(doc.selection?.head ?? anchor, length));

    // Undo history is reset on every switch instead of being kept per tab.
    const reset = historyField.init(() => emptyHistory);
    const effects = historyResetAttached
      ? historyReset.reconfigure(reset)
      : StateEffect.appendConfig.of(historyReset.of(reset));
    historyResetAttached = true;

    suppressChange = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: doc.content },
        selection: EditorSelection.single(anchor, head),
        annotations: Transaction.addToHistory.of(false),
        effects
      });
    } finally {
      suppressChange = false;
    }

    count(doc.content);
    const top = doc.scrollTop ?? 0;
    requestAnimationFrame(() => {
      if (editorWrap && get(activeIndex) === index) editorWrap.scrollTop = top;
    });
  }

  /**
   * Run a tab mutation after the previous one settles. Callers pass a stable
   * tab id so an index captured before the queue drains cannot point at a
   * different document by the time the task runs.
   */
  async function enqueueTab(task: () => Promise<void>): Promise<void> {
    if (disposed) return;
    try {
      await serialise(task);
    } catch (e) {
      console.error('tab operation failed', e);
      notify('Could not update the open tabs', true);
    }
  }

  function hasUnsaveable(): boolean {
    return get(openDocs).some((doc) => doc.dirty && doc.path === null);
  }

  async function selectTab(index: number): Promise<void> {
    const id = get(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at >= 0) await switchTab(at);
    });
  }

  /** True while the inline tab rename owns focus; the editor must not steal it. */
  function renameInputFocused(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLInputElement && active.classList.contains('tab-rename');
  }

  async function switchTab(index: number): Promise<void> {
    if (index < 0 || index >= get(openDocs).length) return;
    const current = get(activeIndex);
    if (index === current) {
      if (!renameInputFocused()) view?.focus();
      return;
    }

    captureViewState(current);
    await flushAutosave();
    // Re-resolve after the await: another queued operation cannot run here,
    // but a closed tab would otherwise leave a dangling index.
    if (index >= get(openDocs).length) return;
    setActive(index);
    loadActive(index);
    // A double-click activates and then opens the rename editor; a slow flush
    // must not finish by yanking focus out of the just-opened input.
    if (!renameInputFocused()) view?.focus();
  }

  async function cycleTab(delta: number): Promise<void> {
    const total = get(openDocs).length;
    if (total < 2) return;
    const next = (get(activeIndex) + delta + total) % total;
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

  async function handleOpen(): Promise<void> {
    await enqueueTab(async () => {
      try {
        const res = await openMarkdownFile();
        if (!res) return;
        await openDocument(res.path, res.contents, res.mtime);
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
  async function openDocument(path: string, contents: string, mtime: number | null): Promise<void> {
    const existing = findDocByPath(path);
    if (existing >= 0) {
      await switchTab(existing);
      return;
    }

    const name = fileName(path);
    const eol = detectEol(contents);
    // Keep the buffer (and the store) in CodeMirror's LF form; `forDisk`
    // restores CRLF only on the way out.
    const text = forEditor(contents);
    const pristine = get(openDocs).findIndex((doc) => doc.path === null && !doc.dirty);

    if (pristine >= 0) {
      const wasActive = pristine === get(activeIndex);
      if (!wasActive) {
        captureViewState(get(activeIndex));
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
      loadActive(pristine);
      view?.focus();
      return;
    }

    const index = addDoc({ path, name, content: text, dirty: false, mtime, eol });
    await switchTab(index);
    view?.focus();
  }

  async function openPath(path: string): Promise<void> {
    await enqueueTab(async () => {
      const existing = findDocByPath(path);
      if (existing >= 0) {
        await switchTab(existing);
        return;
      }
      try {
        const file = await readMarkdownFile(path);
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
   *
   * `text` is the in-memory (LF) snapshot; `mtime` is the new disk mtime.
   */
  function markSaved(id: number, path: string, text: string, mtime: number): void {
    const at = findDocById(id);
    if (at < 0) return;
    const current = get(openDocs)[at];
    const changed = current ? current.content !== text : false;
    updateDoc(at, { path, name: fileName(path), dirty: changed, mtime });
    if (changed && get(activeIndex) === at) scheduleAutosave();
  }

  /** Ask for a destination, refuse a duplicate path, then write the document. */
  async function saveAsDoc(id: number): Promise<void> {
    const initial = findDocById(id);
    if (initial < 0) return;
    const next = await pickSavePath(get(openDocs)[initial]?.name ?? 'Untitled.md');
    if (!next) return;

    const at = findDocById(id);
    if (at < 0) return;

    // Two tabs on one path would silently fork the file; refuse before writing.
    const clash = findDocByPath(next);
    if (clash >= 0 && clash !== at) {
      notify(`${fileName(next)} is already open in another tab`, true);
      return;
    }

    const doc = get(openDocs)[at];
    const text = doc.content;
    // The dialog already confirmed any overwrite, and this tab has no baseline
    // for the destination, so there is no mtime expectation to enforce.
    const mtime = await saveMarkdownFile(next, forDisk(text, doc.eol), null);
    autosaveBlocked.delete(id);
    markSaved(id, next, text, mtime);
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

  /** Disk rename seam; DEV tests replace it because browser dev has no Tauri. */
  let renameFileImpl = renameMarkdownFile;

  /**
   * Inline tab rename. Untitled tabs only change their label; saved files are
   * renamed on disk in the same folder. The caller has already trimmed input.
   */
  async function renameTab(index: number, typedName: string): Promise<void> {
    const id = get(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at < 0) return;
      const doc = get(openDocs)[at];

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
        const clash = get(openDocs).some((other, i) => i !== at && other.name === name);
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
      if (get(activeIndex) === at) await flushAutosave();

      // Flushing can await disk I/O; resolve the tab again before using it.
      const current = findDocById(id);
      if (current < 0) return;
      const oldPath = get(openDocs)[current].path;
      if (!oldPath) return;

      try {
        await renameFileImpl(oldPath, path);
      } catch (e) {
        console.error('rename failed', e);
        const reason = e instanceof Error ? e.message : String(e);
        notify(`Could not rename ${doc.name}: ${reason}`, true);
        return;
      }
      updateDoc(current, { path, name });
    });
  }

  async function handleSave(): Promise<void> {
    const index = get(activeIndex);
    const doc = get(openDocs)[index];
    if (!doc) return;
    clearSaveTimer();
    if (!inTauri) return;

    try {
      // Let any debounced/in-flight autosave finish first so two writes cannot
      // race to the same path out of order.
      await flushAutosave();
      // Resolve again: the flush may have changed the path (or closed the tab).
      const at = findDocById(doc.id);
      if (at < 0) return;
      const current = get(openDocs)[at];
      if (!current.path) {
        await saveAsDoc(doc.id);
        return;
      }
      const path = current.path;
      const text = current.content;
      const mtime = await saveMarkdownFile(path, forDisk(text, current.eol), current.mtime);
      autosaveBlocked.delete(doc.id);
      markSaved(doc.id, path, text, mtime);
    } catch (e) {
      console.error('save failed', e);
      notify(saveError(doc.name, e), true);
    }
  }

  async function handleSaveAs(): Promise<void> {
    const index = get(activeIndex);
    const doc = get(openDocs)[index];
    if (!doc) return;
    clearSaveTimer();
    if (!inTauri) return;

    try {
      await saveAsDoc(doc.id);
    } catch (e) {
      console.error('save-as failed', e);
      notify('Could not save the document', true);
    }
  }

  async function closeTab(index: number): Promise<void> {
    const id = get(openDocs)[index]?.id;
    if (id === undefined) return;
    await enqueueTab(async () => {
      const at = findDocById(id);
      if (at >= 0) await closeTabNow(at);
    });
  }

  async function closeTabNow(index: number): Promise<void> {
    const docs = get(openDocs);
    if (index < 0 || index >= docs.length) return;

    const previousActive = get(activeIndex);
    if (index === previousActive) {
      captureViewState(index);
      await flushAutosave();
    }

    // Re-resolve: flushing can await a disk write.
    const at = get(openDocs).findIndex((doc) => doc.id === docs[index]?.id);
    if (at < 0) return;
    const doc = get(openDocs)[at];
    if (doc?.dirty) {
      // The flush above clears `dirty` for files that wrote successfully, so a
      // prompt here means work exists that could not be autosaved (an untitled
      // tab, or a failed write). Native dialog in the app; confirm in dev.
      const proceed = await confirmDiscard(
        `"${doc.name}" has unsaved changes. Close without saving?`
      );
      if (!proceed) return;
    }

    closeDoc(at);
    const remaining = get(openDocs);

    if (remaining.length === 0) {
      // Same rule as an explicit new tab: the welcome text is launch-only.
      const fresh = addDoc({ path: null, name: 'Untitled.md', content: '' });
      setActive(fresh);
      loadActive(fresh);
      return;
    }

    if (at === previousActive) {
      loadActive(get(activeIndex));
    }
  }

  function installTestApi(): void {
    if (!import.meta.env.DEV) return;
    testWindow().__whisperTabs = {
      openDoc: async (name, content, path = null) => {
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
      },
      selectTab,
      closeTab,
      hasUnsaveable,
      editorText: getText,
      state: () => ({ activeIndex: get(activeIndex), docs: get(openDocs) }),
      setConfirm: (fn) =>
        setConfirmOverride(fn ? async (message: string) => fn(message) : null),
      renameTab,
      setRenameFile: (fn) => {
        renameFileImpl = fn ?? renameMarkdownFile;
      },
      quit: quitSafely,
      checkUpdates,
      setUpdateResult: (result) => {
        checkReleaseImpl =
          typeof result === 'string'
            ? async () => {
                throw new Error(result);
              }
            : async () => result;
      },
      setBrewStatus: (status) => {
        brewStatusImpl = async () => status;
      },
      setUpgrade: (fn) => {
        upgradeImpl = fn ?? homebrewUpgrade;
      },
      isNewer,
      updateState: () => ({
        open: updateOpen,
        version: updateRelease?.version ?? null,
        caskInstalled: updateBrew?.caskInstalled ?? false,
        upgrading: updateUpgrading,
        current: appVersion
      })
    };
  }

  /**
   * Apply the explicit theme, or hand control back to the OS. `system` must
   * remove the attribute: tokens.css uses the media query when it is absent.
   */
  function applyTheme(theme: UiSettings['theme']): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
  }

  /** Reflect persisted UI settings into the document + shell stores. */
  function applySettings(settings: UiSettings): void {
    applyZoom(settings.zoom);
    zoomLevel.set(settings.zoom);
    applyFonts(settings);
    applyMeasure(settings.measure);
    applyTheme(settings.theme);
    // A family change alters line metrics; ask CM to remeasure without
    // reconfiguring state (the caret and undo history stay untouched).
    view?.requestMeasure();
  }

  function openSettings(): void {
    if (settingsOpen) return;
    settingsOpen = true;
  }

  /** Close and put focus back in the editor without moving the selection. */
  function closeSettings(): void {
    if (!settingsOpen) return;
    settingsOpen = false;
    requestAnimationFrame(() => view?.focus());
  }

  function toggleSettings(): void {
    if (settingsOpen) closeSettings();
    else openSettings();
  }

  /**
   * Fetch the latest release and the Homebrew status, then show the dialog.
   * Shared by the app menu and the DEV test seam. A Homebrew failure is not
   * fatal: the dialog can still link to the release page.
   */
  async function checkUpdates(): Promise<void> {
    try {
      const release = await checkReleaseImpl();
      let brew: HomebrewStatus | null = null;
      try {
        brew = await brewStatusImpl();
      } catch (e) {
        console.error('homebrew status failed', e);
      }
      updateRelease = release;
      updateBrew = brew;
      updateError = null;
      updateUpgrading = false;
      updateOpen = true;
    } catch (e) {
      notify(`Could not check for updates: ${errorText(e)}`, true);
    }
  }

  /** Close and put focus back in the editor; the upgrade owns the app after it starts. */
  function closeUpdate(): void {
    if (updateUpgrading) return;
    updateOpen = false;
    requestAnimationFrame(() => view?.focus());
  }

  /**
   * Upgrade the cask in place. Replacing the bundle is as destructive as a
   * quit, so unsaved work gets the same flush + confirmation first. The
   * detached `brew` process relaunches the app after the quit below.
   */
  async function applyUpdate(): Promise<void> {
    if (updateUpgrading) return;
    updateError = null;

    let flushed = true;
    try {
      flushed = await flushAutosave();
    } catch (e) {
      console.error('update flush failed', e);
      flushed = false;
    }
    if (!flushed || hasUnsaveable()) {
      const proceed = await confirmDiscard(
        'This document has unsaved changes. Update without saving?'
      );
      if (!proceed) return;
    }

    updateUpgrading = true;
    try {
      await upgradeImpl();
    } catch (e) {
      updateUpgrading = false;
      updateError = errorText(e);
      return;
    }
    // Browser dev has no app to quit; the DEV seam stops here.
    if (!inTauri) return;
    try {
      await tauriInvoke('quit_app');
    } catch (e) {
      console.error('quit after update failed', e);
      notify('Could not quit the app; quit it manually to finish the update', true);
    }
  }

  /** Brief statusbar readout; every zoom path funnels through here. */
  function announceZoom(): void {
    zoomHint.set(`${Math.round(getSettings().zoom * 100)}%`);
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    zoomHintTimer = setTimeout(() => zoomHint.set(null), 1200);
  }

  const actions: ShortcutHandlers & Record<MenuOnlyAction, () => void> = {
    'new-tab': () => void newTab(),
    open: () => void handleOpen(),
    save: () => void handleSave(),
    'save-as': () => void handleSaveAs(),
    // The shell claims Mod+F before CodeMirror's search keymap sees it, so
    // opening the panel here is the only path (never both).
    find: () => {
      if (view) openFind(view);
    },
    'find-next': () => {
      if (view) findNextMatch(view);
    },
    'find-prev': () => {
      if (view) findPreviousMatch(view);
    },
    'close-tab': () => void closeTab(get(activeIndex)),
    'next-tab': () => void cycleTab(1),
    'prev-tab': () => void cycleTab(-1),
    'zoom-in': () => {
      zoomIn();
      announceZoom();
    },
    'zoom-out': () => {
      zoomOut();
      announceZoom();
    },
    'zoom-reset': () => {
      resetZoom();
      announceZoom();
    },
    // Format menu. The same commands back the CodeMirror keymap.
    'heading-1': () => {
      if (view) formatHeading(view, 1);
    },
    'heading-2': () => {
      if (view) formatHeading(view, 2);
    },
    'heading-3': () => {
      if (view) formatHeading(view, 3);
    },
    'heading-4': () => {
      if (view) formatHeading(view, 4);
    },
    'heading-5': () => {
      if (view) formatHeading(view, 5);
    },
    'heading-6': () => {
      if (view) formatHeading(view, 6);
    },
    paragraph: () => {
      if (view) formatHeading(view, 0);
    },
    bold: () => {
      if (view) formatBold(view);
    },
    italic: () => {
      if (view) formatItalic(view);
    },
    strike: () => {
      if (view) formatStrike(view);
    },
    code: () => {
      if (view) formatCode(view);
    },
    link: () => {
      if (view) formatLink(view);
    },
    // The titlebar checkbox binds this same store, so both paths stay in sync.
    focus: () => focusMode.update((on) => !on),
    github: () => openExternalUrl(GITHUB_URL),
    'markdown-help': () => openExternalUrl(MARKDOWN_REFERENCE_URL),
    'check-updates': () => void checkUpdates()
  };

  /** Native menu ids share the shortcut action ids, so there is one code path. */
  const menuBindings: ReadonlyArray<readonly [string, MenuAction]> = [
    ['menu-new', 'new-tab'],
    ['menu-new-tab', 'new-tab'],
    ['menu-open', 'open'],
    ['menu-save', 'save'],
    ['menu-save-as', 'save-as'],
    ['menu-close-tab', 'close-tab'],
    ['menu-find', 'find'],
    ['menu-find-next', 'find-next'],
    ['menu-find-prev', 'find-prev'],
    ['menu-heading-1', 'heading-1'],
    ['menu-heading-2', 'heading-2'],
    ['menu-heading-3', 'heading-3'],
    ['menu-heading-4', 'heading-4'],
    ['menu-heading-5', 'heading-5'],
    ['menu-heading-6', 'heading-6'],
    ['menu-paragraph', 'paragraph'],
    ['menu-bold', 'bold'],
    ['menu-italic', 'italic'],
    ['menu-strike', 'strike'],
    ['menu-code', 'code'],
    ['menu-link', 'link'],
    ['menu-zoom-in', 'zoom-in'],
    ['menu-zoom-out', 'zoom-out'],
    ['menu-zoom-reset', 'zoom-reset'],
    ['menu-focus', 'focus'],
    ['menu-check-updates', 'check-updates'],
    ['menu-github', 'github'],
    ['menu-markdown-help', 'markdown-help']
  ];

  /** Reload is a destructive action: flush first, and refuse to drop unsaved work. */
  async function reloadSafely(): Promise<void> {
    const flushed = await flushAutosave();
    // A failed disk write is as dangerous as an untitled dirty tab.
    const unsaved = !flushed || hasUnsaveable();
    if (unsaved && !(await confirmDiscard('Reload and lose unsaved changes?'))) {
      return;
    }
    location.reload();
  }

  /**
   * Quit through the backend. The close guard only covers the window button;
   * Cmd+Q arrives as `menu-quit` and the OS quit path as `quit-requested`, so
   * both run this same flush-and-confirm logic before `quit_app` ends the app.
   */
  async function quitSafely(): Promise<void> {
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
      const proceed = await confirmDiscard(
        'This document has unsaved changes. Quit without saving?'
      );
      if (!proceed) return;
    }
    // Browser dev has no app to quit; the flush above is all it needs.
    if (!inTauri) return;
    try {
      await tauriInvoke('quit_app');
    } catch (e) {
      console.error('quit failed', e);
      notify('Could not quit the app', true);
    }
  }

  onMount(() => {
    disposed = false;
    inTauri = isTauri();
    historyResetAttached = false;
    const unsubscribeSettings = subscribeSettings(applySettings);

    // The packaged build reports its version; browser dev keeps the constant.
    void resolveAppVersion().then((version) => {
      if (!disposed) appVersion = version;
    });

    if (get(openDocs).length === 0) {
      addDoc({ path: null, name: 'Untitled.md', content: defaultContent, dirty: false });
      setActive(0);
    }
    const initial = get(openDocs)[get(activeIndex)];

    view = createEditor(editorEl, {
      initialDoc: initial?.content ?? defaultContent,
      resolveImage,
      onChange: (text) => {
        if (suppressChange) return;
        count(text);
        updateDoc(get(activeIndex), { content: text, dirty: true });
        scheduleAutosave();
      }
    });
    count(initial?.content ?? defaultContent);
    view.focus();

    installTestApi();

    // Listener installation is async (dynamic imports). Collect the cleanups
    // locally and only publish them once every await has settled, so a teardown
    // that happens meanwhile can still remove everything.
    void (async () => {
      try {
        const cleanups: Array<() => void> = await Promise.all(
          menuBindings.map(([event, action]) => onMenuEvent(event, () => actions[action]()))
        );
        cleanups.push(await onMenuEvent('menu-reload', () => void reloadSafely()));
        cleanups.push(await onMenuEvent('menu-settings', openSettings));
        // Cmd+Q and the OS/Dock quit request share the close guard's logic.
        cleanups.push(await onMenuEvent('menu-quit', () => void quitSafely()));
        cleanups.push(await onMenuEvent('quit-requested', () => void quitSafely()));
        cleanups.push(await onOpenPath((path) => void openPath(path)));

        // Quitting must flush debounced saves and stop on unsaveable work.
        try {
          cleanups.push(
            await installCloseGuard({
              hasUnsaveable,
              flush: flushAutosave
            })
          );
        } catch (e) {
          console.error('close guard unavailable', e);
          notify('Close protection is unavailable', true);
        }

        if (disposed) {
          cleanups.forEach((fn) => fn());
          return;
        }
        unlistens = cleanups;

        // Cold start via double-click / "Open With Whisper": the OS handed us a
        // path before the UI existed.
        const pending = await takePendingFile();
        if (!disposed && pending) await openPath(pending);
      } catch (e) {
        console.error('failed to install app listeners', e);
        notify('Some shortcuts and menu actions are unavailable', true);
      }
    })();

    const uninstallShortcuts = installShortcuts(actions);

    // Mod+, opens/toggles the settings panel. Kept out of the registry because
    // it must also work while focus is inside the panel's own inputs.
    const onSettingsKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key !== ',') return;
      event.preventDefault();
      toggleSettings();
    };
    window.addEventListener('keydown', onSettingsKey, true);

    // Ctrl/Meta + wheel and WebKit pinch (wheel with ctrlKey) over the editor.
    const onWheel = (event: WheelEvent): void => {
      if (handleZoomWheel(event)) announceZoom();
    };
    editorEl.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      unsubscribeSettings();
      uninstallShortcuts();
      window.removeEventListener('keydown', onSettingsKey, true);
      editorEl.removeEventListener('wheel', onWheel);
    };
  });

  onDestroy(() => {
    disposed = true;
    if (saveTimer) clearTimeout(saveTimer);
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    if (statusTimer) clearTimeout(statusTimer);
    unlistens.forEach((fn) => fn());
    unlistens = [];
    statusMessage.set(null);
    view?.destroy();
    view = undefined;
    if (import.meta.env.DEV && testWindow().__whisperTabs) delete testWindow().__whisperTabs;
  });
</script>

<div class="app" class:focus-mode={$focusMode}>
  <Titlebar
    {inTauri}
    on:open={() => void handleOpen()}
    on:save={() => void handleSave()}
    on:settings={openSettings}
  />

  <Tabs
    on:activate={(event) => void selectTab(event.detail)}
    on:close={(event) => void closeTab(event.detail)}
    on:new-tab={() => void newTab()}
    on:rename={(event) => void renameTab(event.detail.index, event.detail.name)}
  />

  <main class="editor-wrap" bind:this={editorWrap}>
    <div class="editor-column">
      <div class="editor" bind:this={editorEl}></div>
    </div>
  </main>

  <Statusbar />
</div>

{#if settingsOpen}
  <Settings on:close={closeSettings} />
{/if}

{#if updateOpen && updateRelease}
  <UpdateDialog
    currentVersion={appVersion}
    release={updateRelease}
    brew={updateBrew}
    upgrading={updateUpgrading}
    error={updateError}
    on:close={closeUpdate}
    on:upgrade={() => void applyUpdate()}
  />
{/if}

<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { createEditor, defaultContent } from './lib/editor';
  import {
    openMarkdownFile,
    saveMarkdownFile,
    saveMarkdownFileAs,
    onMenuEvent,
    takePendingFile,
    onOpenPath,
    readMarkdownFile,
    isTauri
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
  import {
    activeIndex,
    activePath,
    addDoc,
    charCount,
    closeDoc,
    displayName,
    fileName,
    findDocByPath,
    focusMode,
    openDocs,
    setActive,
    updateDoc,
    wordCount,
    zoomHint,
    zoomLevel,
    type Doc
  } from './app/stores';
  import { get as getSettings, subscribe as subscribeSettings, type UiSettings } from './settings/store';
  import { applyZoom, handleZoomWheel, resetZoom, zoomIn, zoomOut } from './settings/zoom';
  import {
    installShortcuts,
    type ShortcutAction,
    type ShortcutHandlers
  } from './app/shortcuts';

  interface TabsTestApi {
    openDoc(name: string, content: string): Promise<number>;
    selectTab(index: number): Promise<void>;
    closeTab(index: number): Promise<void>;
    state(): { activeIndex: number; docs: Doc[] };
  }

  type TestWindow = Window & { __whisperTabs?: TabsTestApi };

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
  let saveInFlight: Promise<void> | null = null;
  let saveQueued = false;
  let zoomHintTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressChange = false;
  let historyResetAttached = false;

  $: if (typeof document !== 'undefined') document.title = $displayName;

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
  async function persistActive(): Promise<void> {
    const index = get(activeIndex);
    const doc = get(openDocs)[index];
    if (!doc?.path || !inTauri) return;

    const path = doc.path;
    const text = getText();
    try {
      await saveMarkdownFile(path, text);
      // The user may have switched while the disk write was in flight.
      if (get(openDocs)[index]?.path === path) {
        updateDoc(index, { content: text, dirty: false });
      }
    } catch (e) {
      console.error('autosave failed', e);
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
    if (!doc?.path || !inTauri) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      queueSave();
    }, 800);
  }

  /** Flush a pending debounce (and any in-flight write) before leaving a tab. */
  async function flushAutosave(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      queueSave();
    }
    while (saveInFlight) await saveInFlight;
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

  /** Persist the outgoing tab, then load the incoming one. */
  async function selectTab(index: number): Promise<void> {
    if (index < 0 || index >= get(openDocs).length) return;
    const current = get(activeIndex);
    if (index === current) {
      view?.focus();
      return;
    }

    captureViewState(current);
    await flushAutosave();
    setActive(index);
    loadActive(index);
    view?.focus();
  }

  async function cycleTab(delta: number): Promise<void> {
    const total = get(openDocs).length;
    if (total < 2) return;
    const next = (get(activeIndex) + delta + total) % total;
    await selectTab(next);
  }

  async function handleOpen(): Promise<void> {
    const res = await openMarkdownFile();
    if (!res) return;
    await openDocument(res.path, res.contents);
  }

  /** Open into an existing tab, or reuse a pristine Untitled tab. */
  async function openDocument(path: string, contents: string): Promise<void> {
    const existing = findDocByPath(path);
    if (existing >= 0) {
      await selectTab(existing);
      return;
    }

    const name = fileName(path);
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
        content: contents,
        dirty: false,
        selection: { anchor: 0, head: 0 },
        scrollTop: 0
      });
      loadActive(pristine);
      view?.focus();
      return;
    }

    const index = addDoc({ path, name, content: contents, dirty: false });
    await selectTab(index);
    view?.focus();
  }

  async function openPath(path: string): Promise<void> {
    const existing = findDocByPath(path);
    if (existing >= 0) {
      await selectTab(existing);
      return;
    }
    try {
      const contents = await readMarkdownFile(path);
      await openDocument(path, contents);
    } catch (e) {
      console.error('failed to open', path, e);
    }
  }

  async function handleSave(): Promise<void> {
    const index = get(activeIndex);
    const doc = get(openDocs)[index];
    if (!doc) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    const text = getText();
    const next = await saveMarkdownFile(doc.path, text);
    if (next) {
      updateDoc(index, { path: next, name: fileName(next), content: text, dirty: false });
    }
  }

  async function handleSaveAs(): Promise<void> {
    const index = get(activeIndex);
    if (!get(openDocs)[index]) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    const text = getText();
    const next = await saveMarkdownFileAs(text);
    if (next) {
      updateDoc(index, { path: next, name: fileName(next), content: text, dirty: false });
    }
  }

  async function closeTab(index: number): Promise<void> {
    const docs = get(openDocs);
    if (index < 0 || index >= docs.length) return;

    const previousActive = get(activeIndex);
    if (index === previousActive) {
      captureViewState(index);
      await flushAutosave();
    }

    const doc = get(openDocs)[index];
    if (doc?.dirty) {
      // A headless/host view without a dialog leaves the tab untouched.
      if (typeof confirm !== 'function') return;
      if (!confirm(`"${doc.name}" has unsaved changes. Close without saving?`)) return;
    }

    closeDoc(index);
    const remaining = get(openDocs);

    if (remaining.length === 0) {
      const fresh = addDoc({ path: null, name: 'Untitled.md', content: defaultContent });
      setActive(fresh);
      loadActive(fresh);
      return;
    }

    if (index === previousActive) {
      loadActive(get(activeIndex));
    }
  }

  function installTestApi(): void {
    if (!import.meta.env.DEV) return;
    testWindow().__whisperTabs = {
      openDoc: async (name, content) => {
        const index = addDoc({ path: null, name, content, dirty: false });
        await selectTab(index);
        return index;
      },
      selectTab,
      closeTab,
      state: () => ({ activeIndex: get(activeIndex), docs: get(openDocs) })
    };
  }

  /** Reflect persisted UI settings into the document + shell stores. */
  function applySettings(settings: UiSettings): void {
    applyZoom(settings.zoom);
    zoomLevel.set(settings.zoom);
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = settings.theme;
  }

  /** Brief statusbar readout; every zoom path funnels through here. */
  function announceZoom(): void {
    zoomHint.set(`${Math.round(getSettings().zoom * 100)}%`);
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    zoomHintTimer = setTimeout(() => zoomHint.set(null), 1200);
  }

  const actions: ShortcutHandlers = {
    open: () => void handleOpen(),
    save: () => void handleSave(),
    'save-as': () => void handleSaveAs(),
    find: () => console.debug('[shortcuts] Find is not implemented yet'),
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
    }
  };

  /** Native menu ids share the shortcut action ids, so there is one code path. */
  const menuBindings: ReadonlyArray<readonly [string, ShortcutAction]> = [
    ['menu-open', 'open'],
    ['menu-save', 'save'],
    ['menu-save-as', 'save-as'],
    ['menu-zoom-in', 'zoom-in'],
    ['menu-zoom-out', 'zoom-out'],
    ['menu-zoom-reset', 'zoom-reset']
  ];

  onMount(() => {
    inTauri = isTauri();
    historyResetAttached = false;
    const unsubscribeSettings = subscribeSettings(applySettings);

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

    (async () => {
      const menuUnlistens = await Promise.all(
        menuBindings.map(([event, action]) => onMenuEvent(event, () => actions[action]()))
      );
      unlistens = [
        ...menuUnlistens,
        await onMenuEvent('menu-reload', () => location.reload()),
        await onOpenPath((path) => void openPath(path))
      ];

      // Cold start via double-click / "Open With Whisper": the OS handed us a
      // path before the UI existed.
      const pending = await takePendingFile();
      if (pending) await openPath(pending);
    })();

    const uninstallShortcuts = installShortcuts(actions);

    // Ctrl/Meta + wheel and WebKit pinch (wheel with ctrlKey) over the editor.
    const onWheel = (event: WheelEvent): void => {
      if (handleZoomWheel(event)) announceZoom();
    };
    editorEl.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      unsubscribeSettings();
      uninstallShortcuts();
      editorEl.removeEventListener('wheel', onWheel);
    };
  });

  onDestroy(() => {
    if (saveTimer) clearTimeout(saveTimer);
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    unlistens.forEach((fn) => fn());
    view?.destroy();
    view = undefined;
    if (import.meta.env.DEV && testWindow().__whisperTabs) delete testWindow().__whisperTabs;
  });
</script>

<div class="app" class:focus-mode={$focusMode}>
  <Titlebar {inTauri} on:open={() => void handleOpen()} on:save={() => void handleSave()} />

  <Tabs
    on:activate={(event) => void selectTab(event.detail)}
    on:close={(event) => void closeTab(event.detail)}
  />

  <main class="editor-wrap" bind:this={editorWrap}>
    <div class="editor-column">
      <div class="editor" bind:this={editorEl}></div>
    </div>
  </main>

  <Statusbar />
</div>

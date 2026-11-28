<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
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
  import { EditorSelection } from '@codemirror/state';
  import Titlebar from './app/Titlebar.svelte';
  import Statusbar from './app/Statusbar.svelte';
  import {
    activePath,
    charCount,
    dirty,
    displayName,
    focusMode,
    wordCount,
    zoomHint,
    zoomLevel
  } from './app/stores';
  import { get as getSettings, subscribe as subscribeSettings, type UiSettings } from './settings/store';
  import { applyZoom, handleZoomWheel, resetZoom, zoomIn, zoomOut } from './settings/zoom';
  import {
    installShortcuts,
    type ShortcutAction,
    type ShortcutHandlers
  } from './app/shortcuts';

  let editorEl: HTMLDivElement;
  let view: EditorView | undefined;
  let inTauri = false;
  let unlistens: Array<() => void> = [];
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let zoomHintTimer: ReturnType<typeof setTimeout> | undefined;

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

  function setText(text: string): void {
    if (!view) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: EditorSelection.single(0)
    });
  }

  function scheduleAutosave(): void {
    if (!$activePath || !inTauri) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await saveMarkdownFile($activePath, getText());
        dirty.set(false);
      } catch (e) {
        console.error('autosave failed', e);
      }
    }, 800);
  }

  async function handleOpen(): Promise<void> {
    const res = await openMarkdownFile();
    if (!res) return;
    activePath.set(res.path);
    setText(res.contents);
    count(res.contents);
    dirty.set(false);
    view?.focus();
  }

  async function openPath(path: string): Promise<void> {
    try {
      const contents = await readMarkdownFile(path);
      activePath.set(path);
      setText(contents);
      count(contents);
      dirty.set(false);
      view?.focus();
    } catch (e) {
      console.error('failed to open', path, e);
    }
  }

  async function handleSave(): Promise<void> {
    const next = await saveMarkdownFile($activePath, getText());
    if (next) {
      activePath.set(next);
      dirty.set(false);
    }
  }

  async function handleSaveAs(): Promise<void> {
    const next = await saveMarkdownFileAs(getText());
    if (next) {
      activePath.set(next);
      dirty.set(false);
    }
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
    const unsubscribeSettings = subscribeSettings(applySettings);

    view = createEditor(editorEl, {
      initialDoc: defaultContent,
      resolveImage,
      onChange: (text) => {
        count(text);
        dirty.set(true);
        scheduleAutosave();
      }
    });
    count(defaultContent);
    view.focus();

    (async () => {
      const menuUnlistens = await Promise.all(
        menuBindings.map(([event, action]) => onMenuEvent(event, () => actions[action]()))
      );
      unlistens = [
        ...menuUnlistens,
        await onMenuEvent('menu-reload', () => location.reload()),
        await onOpenPath((path) => void openPath(path))
      ];

      // Cold start via double-click / "Open With Bare": the OS handed us a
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
  });
</script>

<div class="app" class:focus-mode={$focusMode}>
  <Titlebar {inTauri} on:open={() => void handleOpen()} on:save={() => void handleSave()} />

  <main class="editor-wrap">
    <div class="editor-column">
      <div class="editor" bind:this={editorEl}></div>
    </div>
  </main>

  <Statusbar />
</div>

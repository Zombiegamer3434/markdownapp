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
  import { activePath, charCount, dirty, displayName, focusMode, wordCount } from './app/stores';

  let editorEl: HTMLDivElement;
  let view: EditorView | undefined;
  let inTauri = false;
  let unlistens: Array<() => void> = [];
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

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

  onMount(() => {
    inTauri = isTauri();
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
      unlistens = [
        await onMenuEvent('menu-open', () => void handleOpen()),
        await onMenuEvent('menu-save', () => void handleSave()),
        await onMenuEvent('menu-save-as', () => void handleSaveAs()),
        await onMenuEvent('menu-reload', () => location.reload()),
        await onOpenPath((path) => void openPath(path))
      ];

      // Cold start via double-click / "Open With Bare": the OS handed us a
      // path before the UI existed.
      const pending = await takePendingFile();
      if (pending) await openPath(pending);
    })();

    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpen();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) void handleSaveAs();
        else void handleSave();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  });

  onDestroy(() => {
    if (saveTimer) clearTimeout(saveTimer);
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

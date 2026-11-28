<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { createEditor, defaultContent } from './lib/editor';
  import {
    openMarkdownFile,
    saveMarkdownFile,
    saveMarkdownFileAs,
    onMenuEvent,
    isTauri
  } from './lib/tauriFile';
  import type { EditorView } from '@codemirror/view';
  import { EditorSelection } from '@codemirror/state';

  let editorEl: HTMLDivElement;
  let view: EditorView | undefined;
  let focusMode = false;
  let words = 0;
  let chars = 0;
  let filePath: string | null = null;
  let dirty = false;
  let inTauri = false;
  let unlistens: Array<() => void> = [];
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  $: docName = filePath ? filePath.split(/[\\/]/).pop() : 'Untitled.md';
  $: displayName = `${docName ?? 'Untitled.md'}${dirty ? ' •' : ''}`;

  function count(text: string): void {
    chars = text.length;
    const trimmed = text.trim();
    words = trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function getText(): string {
    return view?.state.doc.toString() ?? '';
  }

  function setText(text: string): void {
    if (!view) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: EditorSelection.single(0)
    });
  }

  function scheduleAutosave(): void {
    if (!filePath || !inTauri) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await saveMarkdownFile(filePath, getText());
        dirty = false;
      } catch (e) {
        console.error('autosave failed', e);
      }
    }, 800);
  }

  async function handleOpen(): Promise<void> {
    const res = await openMarkdownFile();
    if (!res) return;
    filePath = res.path;
    setText(res.contents);
    count(res.contents);
    dirty = false;
    view?.focus();
  }

  async function handleSave(): Promise<void> {
    const next = await saveMarkdownFile(filePath, getText());
    if (next) {
      filePath = next;
      dirty = false;
    }
  }

  async function handleSaveAs(): Promise<void> {
    const next = await saveMarkdownFileAs(getText());
    if (next) {
      filePath = next;
      dirty = false;
    }
  }

  onMount(() => {
    inTauri = isTauri();
    view = createEditor(editorEl, {
      initialDoc: defaultContent,
      onChange: (text) => {
        count(text);
        dirty = true;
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
        await onMenuEvent('menu-reload', () => location.reload())
      ];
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

<div class="app" class:focus-mode={focusMode}>
  <header class="titlebar" data-tauri-drag-region>
    <span class="doc-name" title={filePath ?? ''}>{displayName}</span>
    <div class="spacer"></div>
    {#if inTauri}
      <button class="tb-btn" on:click={handleOpen}>Open</button>
      <button class="tb-btn" on:click={handleSave}>Save</button>
    {/if}
    <label class="focus-toggle">
      <input type="checkbox" bind:checked={focusMode} />
      Focus
    </label>
  </header>

  <main class="editor-wrap">
    <div class="editor-column">
      <div class="editor" bind:this={editorEl}></div>
    </div>
  </main>

  <footer class="statusbar">
    <span>{words} words</span>
    <span>{chars} chars</span>
  </footer>
</div>

<style>
  .tb-btn {
    -webkit-app-region: no-drag;
    background: transparent;
    border: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    border-radius: 6px;
    padding: 3px 10px;
    cursor: pointer;
  }
  .tb-btn:hover {
    color: var(--fg);
    border-color: var(--muted);
  }
</style>

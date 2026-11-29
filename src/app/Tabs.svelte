<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { cubicInOut } from 'svelte/easing';
  import { flip } from 'svelte/animate';
  import { fly } from 'svelte/transition';
  import { activeIndex, openDocs, type Doc } from './stores';

  const dispatch = createEventDispatcher<{
    activate: number;
    close: number;
    'new-tab': null;
    rename: { index: number; name: string };
  }>();

  /** Word-like continuity, short-circuited when the OS asks for less motion. */
  function motionDuration(ms: number): number {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return reduced ? 0 : ms;
  }

  // The launch tab is already part of the frame, so only tabs added while the
  // app is running slide in; a boot animation would read as a flicker.
  let mounted = false;
  onMount(() => {
    mounted = true;
  });

  /** Tab being renamed; null while every label is read-only. */
  let renamingId: number | null = null;
  let draft = '';
  let renameInput: HTMLInputElement | undefined;
  /**
   * A press that starts while the input is open ends the edit via blur instead
   * of switching tabs; the click that follows must not activate anything.
   */
  let swallowNextActivate = false;

  function activate(index: number): void {
    if (swallowNextActivate) {
      swallowNextActivate = false;
      return;
    }
    dispatch('activate', index);
  }

  async function startRename(doc: Doc, event?: Event): Promise<void> {
    event?.preventDefault();
    event?.stopPropagation();
    renamingId = doc.id;
    draft = doc.name;
    await tick();
    renameInput?.focus();
    renameInput?.select();
  }

  function endRename(): void {
    renamingId = null;
    draft = '';
  }

  function commitRename(): void {
    if (renamingId === null) return;
    const index = $openDocs.findIndex((doc) => doc.id === renamingId);
    const name = draft;
    // Clear first: removing the input can itself fire a blur, which must not
    // dispatch a second rename.
    endRename();
    if (index >= 0) dispatch('rename', { index, name });
  }

  function onRenameKey(event: KeyboardEvent): void {
    // Space and Enter belong to the input; bubbling them would activate the
    // tab and steal focus from the editor behind the rename.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      endRename();
    }
  }

  function onTabsPointerDown(): void {
    // Every click is preceded by its own press, so a fresh press also clears a
    // stale suppression left by a press that never produced a click.
    swallowNextActivate = renamingId !== null;
  }

  function closeTab(event: MouseEvent, index: number): void {
    event.stopPropagation();
    swallowNextActivate = false;
    dispatch('close', index);
  }

  function middleClick(event: MouseEvent, index: number): void {
    if (event.button !== 1) return;
    event.preventDefault();
    swallowNextActivate = false;
    dispatch('close', index);
  }

  function onKey(event: KeyboardEvent, doc: Doc, index: number): void {
    if (event.key === 'F2') {
      event.preventDefault();
      void startRename(doc, event);
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activate(index);
  }

  function onDoubleClick(event: MouseEvent, doc: Doc): void {
    // The close button sits inside the label's row; a double-click there is a
    // close, never a rename. A second double-click while editing must not throw
    // away the draft.
    if (renamingId === doc.id) return;
    if ((event.target as HTMLElement).closest('.tab-close')) return;
    void startRename(doc, event);
  }
</script>

<!--
  The new-tab button follows the last tab inside the scroll viewport, like
  Firefox: it moves and scrolls with the tabs instead of pinning to the right
  edge. It stays outside the tablist role, which keeps the list semantics valid.
-->
<div class="tabs-bar">
  <div class="tabs-scroll">
    <div class="tabs" role="tablist" aria-label="Open documents">
      {#each $openDocs as doc, index (doc.id)}
        <div
          class="tab"
          class:active={index === $activeIndex}
          animate:flip={{ duration: motionDuration(180), easing: cubicInOut }}
          in:fly={{ x: -10, duration: mounted ? motionDuration(180) : 0, easing: cubicInOut }}
          out:fly={{ x: -8, duration: motionDuration(160), easing: cubicInOut }}
          role="tab"
          tabindex="0"
          aria-selected={index === $activeIndex}
          title={doc.path ?? doc.name}
          on:click={() => activate(index)}
          on:auxclick={(event) => middleClick(event, index)}
          on:keydown={(event) => onKey(event, doc, index)}
          on:dblclick={(event) => onDoubleClick(event, doc)}
          on:pointerdown={onTabsPointerDown}
        >
          {#if renamingId === doc.id}
            <input
              class="tab-rename"
              bind:this={renameInput}
              bind:value={draft}
              type="text"
              spellcheck="false"
              aria-label={`Rename ${doc.name}`}
              on:keydown={onRenameKey}
              on:blur={commitRename}
              on:pointerdown|stopPropagation
              on:click|stopPropagation
              on:dblclick|stopPropagation
            />
          {:else}
            <span class="tab-name">{doc.name}</span>
          {/if}
          {#if doc.dirty}
            <span class="tab-dirty" title="Unsaved changes" aria-label="Unsaved changes"></span>
          {/if}
          <button
            class="tab-close"
            type="button"
            title="Close"
            aria-label={`Close ${doc.name}`}
            on:click={(event) => closeTab(event, index)}
          >
            ×
          </button>
        </div>
      {/each}
    </div>
    <button
      class="tab-new"
      type="button"
      title="New tab (⌘T)"
      aria-label="New tab"
      on:click={() => dispatch('new-tab', null)}
    >
      +
    </button>
  </div>
  <div class="tabs-spacer" aria-hidden="true"></div>
</div>

<style>
  .tabs-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: stretch;
    gap: 4px;
    min-height: 34px;
    padding: 0 6px 0 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    user-select: none;
  }

  /* Tabs and the new-tab button share one scroll viewport, so `+` sits right
     after the last tab and scrolls with it (Firefox-style). */
  .tabs-scroll {
    display: flex;
    flex: 0 1 auto;
    align-items: stretch;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
  }

  .tabs {
    display: flex;
    flex: 0 0 auto;
    align-items: stretch;
    gap: 2px;
  }

  /* Pushes the tab strip to the left instead of stretching it. */
  .tabs-spacer {
    flex: 1 1 auto;
    min-width: 0;
  }

  .tab {
    position: relative;
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 8px;
    max-width: 220px;
    padding: 0 6px 0 12px;
    color: var(--muted);
    font-size: 12px;
    cursor: default;
    border-radius: 6px 6px 0 0;
    transition:
      background-color 140ms cubic-bezier(0.65, 0, 0.35, 1),
      color 140ms cubic-bezier(0.65, 0, 0.35, 1);
  }

  .tab:hover {
    color: var(--fg);
    background: var(--faint);
  }

  .tab.active {
    color: var(--fg);
  }

  /* Accent underline matches the rest of the shell's accent colour. It is
     always present so activation can fade it instead of snapping a new box in. */
  .tab::after {
    content: '';
    position: absolute;
    right: 8px;
    bottom: 0;
    left: 8px;
    height: 2px;
    border-radius: 2px 2px 0 0;
    background: var(--accent);
    opacity: 0;
    transition: opacity 140ms cubic-bezier(0.65, 0, 0.35, 1);
  }

  .tab.active::after {
    opacity: 1;
  }

  .tab-name {
    max-width: 170px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* In-place label editor; sized to sit in the label's slot without resizing
     the strip more than a long name already would. */
  .tab-rename {
    flex: 1 1 auto;
    width: 120px;
    min-width: 60px;
    max-width: 170px;
    padding: 1px 4px;
    border: 1px solid var(--accent);
    border-radius: 4px;
    outline: none;
    background: var(--bg);
    color: var(--fg);
    font-family: inherit;
    font-size: 12px;
    line-height: 16px;
    user-select: text;
  }

  .tab-dirty {
    flex: 0 0 auto;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    animation: tab-dirty-in 160ms cubic-bezier(0.65, 0, 0.35, 1) both;
  }

  @keyframes tab-dirty-in {
    from {
      opacity: 0;
      transform: scale(0.4);
    }
  }

  .tab-close {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 140ms cubic-bezier(0.65, 0, 0.35, 1),
      background-color 120ms cubic-bezier(0.65, 0, 0.35, 1),
      color 120ms cubic-bezier(0.65, 0, 0.35, 1);
  }

  .tab:hover .tab-close,
  .tab.active .tab-close,
  .tab-close:focus-visible {
    opacity: 1;
  }

  .tab-close:hover {
    background: var(--selection);
    color: var(--fg);
  }

  .tab:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -2px;
  }

  /* Square-ish target that matches the tab hover/active language. */
  .tab-new {
    display: grid;
    flex: 0 0 auto;
    align-self: center;
    place-items: center;
    width: 26px;
    height: 26px;
    margin: 0 2px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font-size: 17px;
    line-height: 1;
    cursor: pointer;
    transition:
      background-color 140ms cubic-bezier(0.65, 0, 0.35, 1),
      color 140ms cubic-bezier(0.65, 0, 0.35, 1);
  }

  .tab-new:hover {
    background: var(--faint);
    color: var(--fg);
  }

  .tab-new:active {
    background: var(--selection);
    color: var(--fg);
  }

  .tab-new:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -2px;
  }

  /* Every tab motion resolves instantly when the OS asks for reduced motion;
     the Svelte transitions receive duration 0 from `motionDuration`. */
  @media (prefers-reduced-motion: reduce) {
    .tab,
    .tab::after,
    .tab-close,
    .tab-new {
      transition-duration: 0s;
    }

    .tab-dirty {
      animation: none;
    }
  }
</style>

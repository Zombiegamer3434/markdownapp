<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { activeIndex, openDocs } from './stores';

  const dispatch = createEventDispatcher<{ activate: number; close: number; 'new-tab': null }>();

  function activate(index: number): void {
    dispatch('activate', index);
  }

  function closeTab(event: MouseEvent, index: number): void {
    event.stopPropagation();
    dispatch('close', index);
  }

  function middleClick(event: MouseEvent, index: number): void {
    if (event.button !== 1) return;
    event.preventDefault();
    dispatch('close', index);
  }

  function onKey(event: KeyboardEvent, index: number): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activate(index);
  }
</script>

<!--
  The strip is split in two: only `.tabs` scrolls, so the new-tab button stays
  put when the tab row overflows. The button also sits outside the tablist
  role, which is what keeps the list semantics valid.
-->
<div class="tabs-bar">
  <div class="tabs" role="tablist" aria-label="Open documents">
    {#each $openDocs as doc, index (doc.id)}
      <div
        class="tab"
        class:active={index === $activeIndex}
        role="tab"
        tabindex="0"
        aria-selected={index === $activeIndex}
        title={doc.path ?? doc.name}
        on:click={() => activate(index)}
        on:auxclick={(event) => middleClick(event, index)}
        on:keydown={(event) => onKey(event, index)}
      >
        <span class="tab-name">{doc.name}</span>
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

  /* Only this row scrolls; the sibling button never leaves the viewport. */
  .tabs {
    display: flex;
    flex: 1 1 auto;
    align-items: stretch;
    gap: 2px;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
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
  }

  .tab:hover {
    color: var(--fg);
    background: var(--faint);
  }

  .tab.active {
    color: var(--fg);
  }

  /* Accent underline matches the rest of the shell's accent colour. */
  .tab.active::after {
    content: '';
    position: absolute;
    right: 8px;
    bottom: 0;
    left: 8px;
    height: 2px;
    border-radius: 2px 2px 0 0;
    background: var(--accent);
  }

  .tab-name {
    max-width: 170px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tab-dirty {
    flex: 0 0 auto;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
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
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font-size: 17px;
    line-height: 1;
    cursor: pointer;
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
</style>

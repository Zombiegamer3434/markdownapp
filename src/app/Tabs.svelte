<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { activeIndex, openDocs } from './stores';

  const dispatch = createEventDispatcher<{ activate: number; close: number }>();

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

<style>
  .tabs {
    flex: 0 0 auto;
    display: flex;
    align-items: stretch;
    gap: 2px;
    min-height: 34px;
    padding: 0 10px;
    overflow-x: auto;
    overflow-y: hidden;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    scrollbar-width: thin;
    user-select: none;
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
</style>

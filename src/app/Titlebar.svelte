<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { activePath, displayName, focusMode } from './stores';

  export let inTauri = false;

  const dispatch = createEventDispatcher<{ open: null; save: null }>();
</script>

<header class="titlebar" data-tauri-drag-region>
  <span class="doc-name" title={$activePath ?? ''}>{$displayName}</span>
  <div class="spacer"></div>
  {#if inTauri}
    <button class="tb-btn" on:click={() => dispatch('open')}>Open</button>
    <button class="tb-btn" on:click={() => dispatch('save')}>Save</button>
  {/if}
  <label class="focus-toggle">
    <input type="checkbox" bind:checked={$focusMode} />
    Focus
  </label>
</header>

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

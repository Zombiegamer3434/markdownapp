<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { activePath, displayName, focusMode } from './stores';

  export let inTauri = false;

  const dispatch = createEventDispatcher<{ open: null; save: null; settings: null }>();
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
  <button
    class="tb-btn settings-btn"
    type="button"
    aria-label="Settings"
    title="Settings (⌘,)"
    on:click={() => dispatch('settings')}
  >
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.2"
      stroke-linejoin="round"
    >
      <path
        d="M6.7 1.5h2.6l.3 1.6 1 .4 1.3-1 1.8 1.8-1 1.3.4 1 1.6.3v2.6l-1.6.3-.4 1 1 1.3-1.8 1.8-1.3-1-1 .4-.3 1.6H6.7l-.3-1.6-1-.4-1.3 1-1.8-1.8 1-1.3-.4-1-1.6-.3V6.7l1.6-.3.4-1-1-1.3 1.8-1.8 1.3 1 1-.4z"
      />
      <circle cx="8" cy="8" r="2.2" />
    </svg>
  </button>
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
  .settings-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px 5px;
  }
</style>

<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { cubicInOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import { openExternalUrl } from '../files';
  import {
    HOMEBREW_INSTALL_COMMAND,
    isNewer,
    type HomebrewStatus,
    type ReleaseInfo
  } from '../files/update';

  export let currentVersion: string;
  export let release: ReleaseInfo;
  /** Null when the backend could not be asked (browser dev). */
  export let brew: HomebrewStatus | null = null;
  export let upgrading = false;
  export let error: string | null = null;

  const dispatch = createEventDispatcher<{ close: null; upgrade: null }>();

  /** Word-like continuity, short-circuited when the OS asks for less motion. */
  function motionDuration(ms: number): number {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return reduced ? 0 : ms;
  }

  let panelEl: HTMLElement;
  let copied = false;
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  $: upToDate = !isNewer(currentVersion, release.version);
  $: caskInstalled = brew?.caskInstalled ?? false;
  $: canUpgrade = caskInstalled && !upToDate;
  // A long release body would swamp the dialog; the release page has the rest.
  $: notes = release.notes.trim().slice(0, 480).trimEnd();
  $: scrolledNotes = notes.length < release.notes.trim().length ? `${notes}…` : notes;

  function close(): void {
    dispatch('close');
  }

  function upgrade(): void {
    if (!canUpgrade || upgrading) return;
    dispatch('upgrade');
  }

  function openRelease(): void {
    openExternalUrl(release.url);
  }

  function copyInstall(): void {
    const write = navigator.clipboard?.writeText(HOMEBREW_INSTALL_COMMAND);
    if (!write) return;
    void write
      .then(() => {
        copied = true;
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => (copied = false), 1600);
      })
      // The command stays selectable, so a blocked clipboard is not fatal.
      .catch(() => undefined);
  }

  onMount(() => {
    // Capture: Escape must work even if focus stayed on the editor behind us.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || upgrading) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKeyDown, true);
    requestAnimationFrame(() => panelEl?.focus());
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (copyTimer) clearTimeout(copyTimer);
    };
  });
</script>

<div class="update-layer">
  <button
    class="update-scrim"
    type="button"
    aria-label="Close update dialog"
    in:fade={{ duration: motionDuration(180), easing: cubicInOut }}
    out:fade={{ duration: motionDuration(140), easing: cubicInOut }}
    on:click={() => !upgrading && close()}
  ></button>

  <div
    class="update-panel"
    role="dialog"
    aria-modal="true"
    aria-labelledby="update-title"
    tabindex="-1"
    bind:this={panelEl}
    in:scale={{ start: 0.96, duration: motionDuration(180), easing: cubicInOut }}
    out:scale={{ start: 0.98, duration: motionDuration(140), easing: cubicInOut }}
  >
    <div class="update-head">
      <span class="update-title" id="update-title">Check for Updates</span>
      <button
        class="update-close"
        type="button"
        aria-label="Close update dialog"
        disabled={upgrading}
        on:click={close}
      >
        ×
      </button>
    </div>

    <p class="update-versions">
      <span class="update-version" id="update-current">Whisper {currentVersion}</span>
      <span class="update-arrow" aria-hidden="true">→</span>
      <span class="update-version update-version-latest" id="update-latest">
        {release.version}
      </span>
    </p>

    {#if upToDate}
      <p class="update-status" id="update-uptodate">You're on the latest version.</p>
    {:else}
      <p class="update-status">A newer version is available.</p>
    {/if}

    {#if scrolledNotes}
      <pre class="update-notes" id="update-notes">{scrolledNotes}</pre>
    {/if}

    {#if caskInstalled}
      <p class="update-hint" id="update-brew-hint">
        Homebrew will upgrade the cask and relaunch Whisper when it finishes.
      </p>
    {:else}
      <p class="update-hint" id="update-install-hint">
        {brew
          ? 'Homebrew can only upgrade a cask install, and this copy was installed another way.'
          : 'Homebrew was not found, so Whisper cannot upgrade itself from here.'}
        Install the cask once and updates work from this dialog.
      </p>
      <pre class="update-command" id="update-install-command">{HOMEBREW_INSTALL_COMMAND}</pre>
      <button class="update-copy" type="button" id="update-copy-install" on:click={copyInstall}>
        {copied ? 'Copied' : 'Copy install command'}
      </button>
    {/if}

    {#if upgrading}
      <p class="update-status update-progress" id="update-progress">
        Updating… Whisper will quit and reopen when Homebrew finishes.
      </p>
    {/if}
    {#if error}
      <p class="update-error" id="update-error">{error}</p>
    {/if}

    <div class="update-actions">
      <button
        class="update-primary"
        type="button"
        id="update-now"
        disabled={!canUpgrade || upgrading}
        on:click={upgrade}
      >
        {upgrading ? 'Updating…' : 'Update with Homebrew'}
      </button>
      <button class="update-secondary" type="button" id="update-release" on:click={openRelease}>
        Open Release Page
      </button>
      <button
        class="update-secondary"
        type="button"
        id="update-later"
        disabled={upgrading}
        on:click={close}
      >
        Later
      </button>
    </div>
  </div>
</div>

<style>
  .update-layer {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 16vh 16px 16px;
  }

  /* Full-screen button so the scrim stays keyboard reachable. */
  .update-scrim {
    position: absolute;
    inset: 0;
    padding: 0;
    border: 0;
    background: rgba(0, 0, 0, 0.3);
    cursor: default;
  }

  .update-panel {
    position: relative;
    width: 440px;
    max-width: 100%;
    max-height: 100%;
    overflow-y: auto;
    padding: 16px 18px 18px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.28);
    font-family: var(--sans);
    font-size: 13px;
    outline: none;
  }

  .update-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }

  .update-title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .update-close {
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
    padding: 2px 5px;
    border-radius: 6px;
    cursor: pointer;
  }

  .update-close:hover:not(:disabled) {
    color: var(--fg);
    background: var(--code-bg);
  }

  .update-versions {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 4px;
    font-variant-numeric: tabular-nums;
  }

  .update-version {
    color: var(--muted);
  }

  .update-version-latest {
    color: var(--fg);
    font-weight: 600;
  }

  .update-arrow {
    color: var(--muted);
  }

  .update-status {
    margin: 0 0 10px;
    color: var(--fg);
  }

  .update-progress {
    color: var(--accent);
  }

  .update-notes {
    margin: 0 0 10px;
    padding: 8px 10px;
    max-height: 150px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--code-bg);
    color: var(--fg);
    font-family: var(--mono);
    font-size: 11px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .update-hint {
    margin: 0 0 8px;
    color: var(--muted);
    line-height: 1.5;
  }

  .update-command {
    margin: 0 0 8px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--code-bg);
    color: var(--fg);
    font-family: var(--mono);
    font-size: 11px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: all;
  }

  .update-copy {
    margin-bottom: 10px;
    padding: 3px 9px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .update-copy:hover {
    background: var(--code-bg);
  }

  .update-error {
    margin: 0 0 10px;
    color: #d94f4f;
    line-height: 1.5;
  }

  .update-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--faint);
  }

  .update-actions button {
    padding: 5px 12px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    transition:
      background-color 140ms cubic-bezier(0.65, 0, 0.35, 1),
      opacity 140ms cubic-bezier(0.65, 0, 0.35, 1);
  }

  .update-actions button:hover:not(:disabled) {
    background: var(--code-bg);
  }

  .update-actions .update-primary {
    border-color: transparent;
    background: var(--accent);
    color: #ffffff;
  }

  .update-actions .update-primary:hover:not(:disabled) {
    background: var(--accent);
    opacity: 0.85;
  }

  .update-actions button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .update-close:focus-visible,
  .update-copy:focus-visible,
  .update-actions button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  @media (prefers-reduced-motion: reduce) {
    .update-actions button {
      transition: none;
    }
  }
</style>

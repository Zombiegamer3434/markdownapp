<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { cubicInOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import {
    MEASURE_DEFAULT,
    MEASURE_MAX,
    MEASURE_MIN,
    MEASURE_STEP,
    get,
    setBodyFont,
    setCodeFont,
    setHeadingFont,
    setMeasure,
    setTheme,
    subscribe,
    type Theme
  } from '../settings/store';
  import {
    CUSTOM_FONT,
    DEFAULT_FONT,
    FONT_GROUPS,
    fontSelectValue,
    normalizeFontStack
  } from '../settings/fonts';
  import { resetZoom, zoomIn, zoomOut } from '../settings/zoom';

  // Same observable as the shell: Svelte's `$settingsStore` sugar only needs
  // the store contract, so the settings module stays Svelte-free.
  const settingsStore = { subscribe };
  const dispatch = createEventDispatcher<{ close: null }>();

  /** Word-like continuity, short-circuited when the OS asks for less motion. */
  function motionDuration(ms: number): number {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return reduced ? 0 : ms;
  }

  let panelEl: HTMLElement;

  const initial = get();
  let bodySelect = fontSelectValue(initial.bodyFont);
  let headingSelect = fontSelectValue(initial.headingFont);
  let codeSelect = fontSelectValue(initial.codeFont);
  let bodyCustom = initial.bodyFont ?? '';
  let headingCustom = initial.headingFont ?? '';
  let codeCustom = initial.codeFont ?? '';
  let zoomPercent = Math.round(initial.zoom * 100);
  let currentTheme: Theme = initial.theme;
  let measure = initial.measure;

  // The panel is mounted fresh on every open, so local copies only need to
  // follow the store for things the panel itself changes (zoom, theme, width).
  $: zoomPercent = Math.round($settingsStore.zoom * 100);
  $: currentTheme = $settingsStore.theme;
  $: measure = $settingsStore.measure;

  function onMeasureInput(event: Event): void {
    // Dragging the range updates the column live; the store persists each step.
    const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
    if (Number.isFinite(value)) setMeasure(value);
  }

  function onMeasureChange(event: Event): void {
    // The number field commits on Enter/blur; an empty value is left alone.
    const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
    if (Number.isFinite(value)) setMeasure(value);
  }

  function resetMeasure(): void {
    setMeasure(MEASURE_DEFAULT);
  }

  function close(): void {
    dispatch('close');
  }

  function onBodySelect(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === DEFAULT_FONT) {
      bodyCustom = '';
      setBodyFont(null);
    } else if (value === CUSTOM_FONT) {
      setBodyFont(normalizeFontStack(bodyCustom));
    } else {
      bodyCustom = value;
      setBodyFont(value);
    }
  }

  function onBodyInput(event: Event): void {
    bodyCustom = (event.currentTarget as HTMLInputElement).value;
    bodySelect = CUSTOM_FONT;
    setBodyFont(normalizeFontStack(bodyCustom));
  }

  function onHeadingSelect(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === DEFAULT_FONT) {
      headingCustom = '';
      setHeadingFont(null);
    } else if (value === CUSTOM_FONT) {
      setHeadingFont(normalizeFontStack(headingCustom));
    } else {
      headingCustom = value;
      setHeadingFont(value);
    }
  }

  function onHeadingInput(event: Event): void {
    headingCustom = (event.currentTarget as HTMLInputElement).value;
    headingSelect = CUSTOM_FONT;
    setHeadingFont(normalizeFontStack(headingCustom));
  }

  function onCodeSelect(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === DEFAULT_FONT) {
      codeCustom = '';
      setCodeFont(null);
    } else if (value === CUSTOM_FONT) {
      setCodeFont(normalizeFontStack(codeCustom));
    } else {
      codeCustom = value;
      setCodeFont(value);
    }
  }

  function onCodeInput(event: Event): void {
    codeCustom = (event.currentTarget as HTMLInputElement).value;
    codeSelect = CUSTOM_FONT;
    setCodeFont(normalizeFontStack(codeCustom));
  }

  onMount(() => {
    // Capture: Escape must work even if focus stayed on the editor behind us.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKeyDown, true);
    // Focus the dialog container, not a <select>: opening a dropdown on mount
    // would swallow the pointer and read as a native bug.
    requestAnimationFrame(() => panelEl?.focus());
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });
</script>

<div class="settings-layer">
  <button
    class="settings-scrim"
    type="button"
    aria-label="Close settings"
    in:fade={{ duration: motionDuration(180), easing: cubicInOut }}
    out:fade={{ duration: motionDuration(140), easing: cubicInOut }}
    on:click={close}
  ></button>

  <div
    class="settings-panel"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
    bind:this={panelEl}
    in:scale={{
      start: 0.96,
      duration: motionDuration(180),
      easing: cubicInOut
    }}
    out:scale={{
      start: 0.98,
      duration: motionDuration(140),
      easing: cubicInOut
    }}
  >
    <div class="settings-head">
      <span class="settings-title" id="settings-title">Settings</span>
      <button class="settings-close" type="button" aria-label="Close settings" on:click={close}>
        ×
      </button>
    </div>

    <div class="settings-group">
      <p class="settings-group-title">Typography</p>

      <div class="settings-row">
        <label for="settings-body-font">Body font</label>
        <select
          id="settings-body-font"
          class="settings-select"
          bind:value={bodySelect}
          on:change={onBodySelect}
        >
          {#each FONT_GROUPS as group}
            <optgroup label={group.label}>
              {#each group.options as option}
                <option value={option.value ?? DEFAULT_FONT}>{option.label}</option>
              {/each}
            </optgroup>
          {/each}
          <option value={CUSTOM_FONT}>Custom…</option>
        </select>
      </div>
      <div class="settings-row">
        <label for="settings-body-custom">Body custom</label>
        <input
          id="settings-body-custom"
          class="settings-input"
          type="text"
          spellcheck="false"
          placeholder="Georgia, serif"
          bind:value={bodyCustom}
          on:input={onBodyInput}
        />
      </div>

      <div class="settings-row">
        <label for="settings-heading-font">Heading font</label>
        <select
          id="settings-heading-font"
          class="settings-select"
          bind:value={headingSelect}
          on:change={onHeadingSelect}
        >
          {#each FONT_GROUPS as group}
            <optgroup label={group.label}>
              {#each group.options as option}
                <option value={option.value ?? DEFAULT_FONT}>{option.label}</option>
              {/each}
            </optgroup>
          {/each}
          <option value={CUSTOM_FONT}>Custom…</option>
        </select>
      </div>
      <div class="settings-row">
        <label for="settings-heading-custom">Heading custom</label>
        <input
          id="settings-heading-custom"
          class="settings-input"
          type="text"
          spellcheck="false"
          placeholder="-apple-system, sans-serif"
          bind:value={headingCustom}
          on:input={onHeadingInput}
        />
      </div>

      <div class="settings-row">
        <label for="settings-code-font">Code font</label>
        <select
          id="settings-code-font"
          class="settings-select"
          bind:value={codeSelect}
          on:change={onCodeSelect}
        >
          {#each FONT_GROUPS as group}
            <optgroup label={group.label}>
              {#each group.options as option}
                <option value={option.value ?? DEFAULT_FONT}>{option.label}</option>
              {/each}
            </optgroup>
          {/each}
          <option value={CUSTOM_FONT}>Custom…</option>
        </select>
      </div>
      <div class="settings-row">
        <label for="settings-code-custom">Code custom</label>
        <input
          id="settings-code-custom"
          class="settings-input"
          type="text"
          spellcheck="false"
          placeholder="Menlo, monospace"
          bind:value={codeCustom}
          on:input={onCodeInput}
        />
      </div>
    </div>

    <div class="settings-group">
      <p class="settings-group-title">View</p>

      <div class="settings-row">
        <label for="settings-measure">Text width</label>
        <div class="settings-measure">
          <input
            id="settings-measure"
            class="settings-range"
            type="range"
            min={MEASURE_MIN}
            max={MEASURE_MAX}
            step={MEASURE_STEP}
            value={measure}
            aria-valuetext={`${measure} px`}
            on:input={onMeasureInput}
          />
          <input
            id="settings-measure-value"
            class="settings-number"
            type="number"
            min={MEASURE_MIN}
            max={MEASURE_MAX}
            step={MEASURE_STEP}
            value={measure}
            aria-label="Text width in pixels"
            on:change={onMeasureChange}
          />
          <span class="settings-unit">px</span>
          <button
            type="button"
            class="settings-reset"
            id="settings-measure-reset"
            title="Reset text width to 720 px"
            on:click={resetMeasure}
          >
            Reset
          </button>
        </div>
      </div>

      <div class="settings-row">
        <span class="settings-label">Zoom</span>
        <div class="settings-inline">
          <div class="settings-zoom">
            <button type="button" id="settings-zoom-out" aria-label="Zoom out" on:click={zoomOut}>
              −
            </button>
            <span class="settings-zoom-value" id="settings-zoom-value">{zoomPercent}%</span>
            <button type="button" id="settings-zoom-in" aria-label="Zoom in" on:click={zoomIn}>
              +
            </button>
          </div>
          <button
            type="button"
            class="settings-reset"
            id="settings-zoom-reset"
            title="Reset zoom to 100%"
            on:click={resetZoom}
          >
            100%
          </button>
        </div>
      </div>

      <div class="settings-row">
        <label for="settings-theme-system">Theme</label>
        <div class="settings-segment" role="group" aria-label="Theme">
          <button
            type="button"
            id="settings-theme-system"
            class:active={currentTheme === 'system'}
            on:click={() => setTheme('system')}
          >
            System
          </button>
          <button
            type="button"
            id="settings-theme-light"
            class:active={currentTheme === 'light'}
            on:click={() => setTheme('light')}
          >
            Light
          </button>
          <button
            type="button"
            id="settings-theme-dark"
            class:active={currentTheme === 'dark'}
            on:click={() => setTheme('dark')}
          >
            Dark
          </button>
        </div>
      </div>
    </div>
  </div>
</div>

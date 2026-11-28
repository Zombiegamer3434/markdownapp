/**
 * Persisted UI settings (zoom, theme + font families).
 *
 * Deliberately framework-free: the editor bootstrap and plain TS modules may
 * import it too. The API is a tiny observable, compatible with Svelte's store
 * contract (`subscribe` calls the listener immediately), but with no Svelte
 * dependency.
 */

export type Theme = 'system' | 'light' | 'dark';

/** A CSS font-family stack, or null for the built-in token stack. */
export type FontSetting = string | null;

export interface UiSettings {
  zoom: number;
  theme: Theme;
  /** Width of the text column in CSS pixels (excludes the side gaps). */
  measure: number;
  bodyFont: FontSetting;
  headingFont: FontSetting;
  codeFont: FontSetting;
}

type Listener = (settings: UiSettings) => void;

/** Bump the suffix when the shape changes; old keys are then ignored. */
const STORAGE_KEY = 'whisper.ui.settings.v1';
/** Key used before the app was renamed to Whisper; read once for continuity. */
const LEGACY_STORAGE_KEY = 'bare.ui.settings.v1';
const STORAGE_VERSION = 1;

export const ZOOM_MIN = 0.6;
export const ZOOM_MAX = 2.4;
export const ZOOM_STEP = 0.1;

export const MEASURE_MIN = 320;
export const MEASURE_MAX = 1600;
export const MEASURE_STEP = 20;
export const MEASURE_DEFAULT = 720;

const DEFAULT_SETTINGS: UiSettings = {
  zoom: 1,
  theme: 'system',
  measure: MEASURE_DEFAULT,
  bodyFont: null,
  headingFont: null,
  codeFont: null
};

/** Clamp to the allowed range and snap to the nearest 0.1 step. */
export function normalizeZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.zoom;
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  // Multiply/divide instead of dividing by 0.1: avoids 1.2000000000000002.
  return Math.round(clamped * 10) / 10;
}

/**
 * Clamp to the allowed range and round to whole pixels.
 *
 * Deliberately not snapped to MEASURE_STEP: the slider steps by 20, but a
 * typed value like 837 must survive a reload unchanged.
 */
export function normalizeMeasure(value: number): number {
  if (!Number.isFinite(value)) return MEASURE_DEFAULT;
  return Math.round(Math.min(MEASURE_MAX, Math.max(MEASURE_MIN, value)));
}

function isTheme(value: unknown): value is Theme {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** Treat every non-empty string as a stack; empty/other values mean "default". */
function readFont(value: unknown): FontSetting {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function load(): UiSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };

    // Validate each field independently: a corrupt zoom must not discard theme.
    const data = parsed as Record<string, unknown>;
    return {
      zoom: typeof data.zoom === 'number' ? normalizeZoom(data.zoom) : DEFAULT_SETTINGS.zoom,
      theme: isTheme(data.theme) ? data.theme : DEFAULT_SETTINGS.theme,
      measure:
        typeof data.measure === 'number'
          ? normalizeMeasure(data.measure)
          : DEFAULT_SETTINGS.measure,
      bodyFont: readFont(data.bodyFont),
      headingFont: readFont(data.headingFont),
      codeFont: readFont(data.codeFont)
    };
  } catch {
    // Unreadable/corrupt storage is equivalent to first launch.
    return { ...DEFAULT_SETTINGS };
  }
}

let settings: UiSettings = load();
const listeners = new Set<Listener>();

function snapshot(): UiSettings {
  return { ...settings };
}

function persist(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, ...settings }));
  } catch {
    // Private mode / quota: in-memory settings still work for this session.
  }
}

function notify(): void {
  const value = snapshot();
  for (const listener of listeners) listener(value);
}

/** Current settings (a copy; mutate through the setters). */
export function get(): UiSettings {
  return snapshot();
}

export function setZoom(value: number): void {
  const zoom = normalizeZoom(value);
  if (zoom === settings.zoom) return;
  settings = { ...settings, zoom };
  persist();
  notify();
}

export function setTheme(theme: Theme): void {
  if (theme === settings.theme) return;
  settings = { ...settings, theme };
  persist();
  notify();
}

export function setMeasure(value: number): void {
  const measure = normalizeMeasure(value);
  if (measure === settings.measure) return;
  settings = { ...settings, measure };
  persist();
  notify();
}

function setFont(field: 'bodyFont' | 'headingFont' | 'codeFont', value: FontSetting): void {
  const font = readFont(value);
  if (font === settings[field]) return;
  settings = { ...settings, [field]: font };
  persist();
  notify();
}

export function setBodyFont(value: FontSetting): void {
  setFont('bodyFont', value);
}

export function setHeadingFont(value: FontSetting): void {
  setFont('headingFont', value);
}

export function setCodeFont(value: FontSetting): void {
  setFont('codeFont', value);
}

/** Subscribe to changes; the listener is invoked immediately with the current value. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(snapshot());
  return () => {
    listeners.delete(listener);
  };
}

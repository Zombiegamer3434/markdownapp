/**
 * Persisted UI settings (zoom + theme).
 *
 * Deliberately framework-free: the editor bootstrap and plain TS modules may
 * import it too. The API is a tiny observable, compatible with Svelte's store
 * contract (`subscribe` calls the listener immediately), but with no Svelte
 * dependency.
 */

export type Theme = 'system' | 'light' | 'dark';

export interface UiSettings {
  zoom: number;
  theme: Theme;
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

const DEFAULT_SETTINGS: UiSettings = { zoom: 1, theme: 'system' };

/** Clamp to the allowed range and snap to the nearest 0.1 step. */
export function normalizeZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.zoom;
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  // Multiply/divide instead of dividing by 0.1: avoids 1.2000000000000002.
  return Math.round(clamped * 10) / 10;
}

function isTheme(value: unknown): value is Theme {
  return value === 'system' || value === 'light' || value === 'dark';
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
      theme: isTheme(data.theme) ? data.theme : DEFAULT_SETTINGS.theme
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

/** Subscribe to changes; the listener is invoked immediately with the current value. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(snapshot());
  return () => {
    listeners.delete(listener);
  };
}

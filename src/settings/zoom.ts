/**
 * Zoom helpers.
 *
 * The persisted number in `./store` is the source of truth; this module only
 * translates it into CSS custom properties and steps it for shortcuts/wheel.
 */

import { ZOOM_STEP, get, setZoom } from './store';

const BASE_FONT_SIZE_PX = 16;
const BASE_LINE_HEIGHT = 1.75;

/** Push the current (or given) zoom into the document as CSS variables. */
export function applyZoom(zoom: number = get().zoom): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--editor-font-size', `${BASE_FONT_SIZE_PX * zoom}px`);
  root.style.setProperty('--editor-line-height', String(BASE_LINE_HEIGHT));
}

function step(delta: number): number {
  setZoom(get().zoom + delta);
  return get().zoom;
}

export function zoomIn(): number {
  return step(ZOOM_STEP);
}

export function zoomOut(): number {
  return step(-ZOOM_STEP);
}

export function resetZoom(): number {
  setZoom(1);
  return get().zoom;
}

/**
 * Handle a Ctrl/Meta + wheel gesture. WebKit reports trackpad pinch as a wheel
 * event with `ctrlKey` set, so this covers both.
 *
 * @returns true when the event was a zoom gesture and was consumed.
 */
export function handleZoomWheel(event: WheelEvent): boolean {
  if (!event.ctrlKey && !event.metaKey) return false;
  // Must be prevented here (listener is non-passive) so the webview does not
  // apply its own page zoom as well.
  event.preventDefault();
  if (event.deltaY < 0) zoomIn();
  else if (event.deltaY > 0) zoomOut();
  return true;
}

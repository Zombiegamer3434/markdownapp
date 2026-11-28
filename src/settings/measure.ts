/**
 * Text-column width helper.
 *
 * The persisted number in `./store` is the source of truth; this module only
 * translates it into a CSS custom property. The column is centred by the shell
 * flexbox, so the side padding is whatever space is left over — never computed
 * in JS.
 */

import { MEASURE_DEFAULT, get } from './store';

/** Push the current (or given) text width into the document, in px. */
export function applyMeasure(measure: number = get().measure): void {
  if (typeof document === 'undefined') return;
  const px = Number.isFinite(measure) ? measure : MEASURE_DEFAULT;
  document.documentElement.style.setProperty('--editor-measure', `${px}px`);
}

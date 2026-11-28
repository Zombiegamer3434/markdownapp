/**
 * Font catalogue + CSS variable application.
 *
 * A webview cannot enumerate installed families (the Font Access API is not
 * available in WKWebView and would need a permission prompt elsewhere), so the
 * picker offers a curated list of families that ship with macOS — the app's
 * primary target — plus a free-text stack per role. Unknown families simply
 * fall back to the next entry, exactly as CSS does.
 */

import type { FontSetting, UiSettings } from './store';

/** Sentinel for "the list does not contain this stack; use the text field". */
export const CUSTOM_FONT = '__custom__';
/** Sentinel for the built-in token stack (stored as null). */
export const DEFAULT_FONT = '';

export interface FontOption {
  label: string;
  /** A complete CSS family stack, or null for the built-in token stack. */
  value: FontSetting;
}

export interface FontGroup {
  label: string;
  options: readonly FontOption[];
}

const DEFAULT_OPTION: FontOption = { label: 'System default', value: null };

/**
 * Stacks are stored exactly as they are applied, so the picker can recognise
 * a value it offers. Families with spaces are double-quoted here to match what
 * `normalizeFontStack` emits for custom input.
 */
export const FONT_GROUPS: readonly FontGroup[] = [
  {
    label: 'Serif',
    options: [
      DEFAULT_OPTION,
      { label: 'New York', value: '"New York", Georgia, "Times New Roman", serif' },
      { label: 'Georgia', value: 'Georgia, serif' },
      {
        label: 'Palatino',
        value: 'Palatino, "Palatino Linotype", "Book Antiqua", serif'
      },
      { label: 'Charter', value: 'Charter, "Bitstream Charter", Georgia, serif' },
      {
        label: 'Iowan Old Style',
        value: '"Iowan Old Style", "Palatino Linotype", Georgia, serif'
      },
      {
        label: 'Baskerville',
        value: 'Baskerville, "Baskerville Old Face", Georgia, serif'
      }
    ]
  },
  {
    label: 'Sans',
    options: [
      DEFAULT_OPTION,
      {
        label: 'SF (-apple-system)',
        value: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Helvetica, Arial, sans-serif'
      },
      {
        label: 'Helvetica Neue',
        value: '"Helvetica Neue", Helvetica, Arial, sans-serif'
      },
      { label: 'Avenir Next', value: '"Avenir Next", Avenir, "Helvetica Neue", sans-serif' },
      { label: 'Inter', value: 'Inter, -apple-system, "Segoe UI", sans-serif' },
      { label: 'Georgia', value: 'Georgia, serif' }
    ]
  },
  {
    label: 'Mono',
    options: [
      DEFAULT_OPTION,
      { label: 'SF Mono', value: '"SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace' },
      { label: 'Menlo', value: 'Menlo, Monaco, "DejaVu Sans Mono", monospace' },
      { label: 'Monaco', value: 'Monaco, Menlo, monospace' },
      { label: 'JetBrains Mono', value: '"JetBrains Mono", Menlo, monospace' }
    ]
  }
];

const KNOWN_STACKS: ReadonlySet<string> = new Set(
  FONT_GROUPS.flatMap((group) =>
    group.options
      .map((option) => option.value)
      .filter((value): value is string => value !== null)
  )
);

/** Generic keywords must stay unquoted; everything else is a family name. */
const GENERIC_FAMILIES =
  /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|emoji|math|fangsong)$/i;

/**
 * Normalise a user-entered family/stack: trim, drop empty entries, and quote
 * families that contain spaces (or other CSS-identifier-breaking characters).
 * Existing quotes are preserved so `'Iowan Old Style', serif` is not requoted.
 */
export function normalizeFontStack(input: string | null | undefined): string | null {
  const trimmed = input?.trim();
  if (!trimmed) return null;

  const families = trimmed
    .split(',')
    .map((part) => {
      const family = part.trim();
      if (!family) return '';
      if (/^(['"]).*\1$/.test(family)) return family;
      if (GENERIC_FAMILIES.test(family)) return family;
      // Quoting is valid for any family; needed once whitespace is involved.
      return /[\s]/.test(family) ? `"${family}"` : family;
    })
    .filter(Boolean);

  return families.length > 0 ? families.join(', ') : null;
}

/** Select value for a persisted stack: the stack itself, '' or the custom sentinel. */
export function fontSelectValue(stack: FontSetting): string {
  if (!stack) return DEFAULT_FONT;
  return KNOWN_STACKS.has(stack) ? stack : CUSTOM_FONT;
}

function setFontVar(name: string, value: FontSetting): void {
  const root = document.documentElement;
  const stack = normalizeFontStack(value);
  // Removing the inline property restores the token's fallback (`--serif` etc.).
  if (stack) root.style.setProperty(name, stack);
  else root.style.removeProperty(name);
}

/** Push the three optional families into the document as CSS variables. */
export function applyFonts(
  fonts: Pick<UiSettings, 'bodyFont' | 'headingFont' | 'codeFont'>
): void {
  if (typeof document === 'undefined') return;
  setFontVar('--body-font', fonts.bodyFont);
  setFontVar('--heading-font', fonts.headingFont);
  setFontVar('--code-font', fonts.codeFont);
}

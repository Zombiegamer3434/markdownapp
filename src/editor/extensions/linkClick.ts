/**
 * Cmd/Ctrl+click on a rendered link label opens its URL.
 *
 * Live preview (`inline/links.ts`) marks the label with `.ty-link` while hiding
 * the brackets and URL, so the visible text is a plain span. Plain clicks must
 * keep placing the caret; only the platform "open link" modifier is claimed.
 */

import { type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { LINK_RE } from '../livePreview/context';

/** Opening strategy is injected so this module never imports Tauri/app code. */
export interface LinkClickOptions {
  openExternal: (url: string) => void;
}

/** Schemes this feature is allowed to hand to the OS / a new tab. */
const HTTP_RE = /^https?:\/\//i;
const MAILTO_RE = /^mailto:/i;

/** URL of the link whose *label* contains `pos`, or null. */
function linkUrlAt(view: EditorView, pos: number): string | null {
  const line = view.state.doc.lineAt(pos);
  const offset = pos - line.from;

  for (const match of line.text.matchAll(LINK_RE)) {
    const start = match.index ?? 0;
    const closeBracket = match[0].indexOf(']');
    if (closeBracket < 0) continue;

    // Label span excludes the brackets; the click must land inside it.
    const labelStart = start + 1;
    const labelEnd = start + closeBracket;
    if (offset < labelStart || offset > labelEnd) continue;

    // `[label](url)` -> url between `](` and the trailing `)`.
    return match[0].slice(closeBracket + 2, match[0].length - 1).trim();
  }
  return null;
}

/** Accept only absolute http(s)/mailto URLs; reject `javascript:` and relatives. */
function safeUrl(raw: string): string | null {
  const url = raw.trim();
  if (!HTTP_RE.test(url) && !MAILTO_RE.test(url)) return null;

  try {
    const parsed = new URL(url);
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return null;
    return url;
  } catch {
    return null;
  }
}

/** Cmd (macOS) / Ctrl (elsewhere) + click on `.ty-link`. */
export function linkClick(options: LinkClickOptions): Extension {
  return EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0) return false;
      if (!event.metaKey && !event.ctrlKey) return false;

      const target = event.target;
      if (!(target instanceof Element)) return false;

      const label = target.closest('.ty-link');
      if (!label) return false;

      let pos: number;
      try {
        pos = view.posAtDOM(label, 0);
      } catch {
        return false;
      }

      const url = safeUrl(linkUrlAt(view, pos) ?? '');
      if (!url) return false;

      // Claim the mousedown so CodeMirror does not move the caret.
      event.preventDefault();
      options.openExternal(url);
      return true;
    }
  });
}

import {
  EditorState,
  RangeSetBuilder,
  type Extension
} from '@codemirror/state';
import {
  EditorView,
  Decoration,
  type DecorationSet,
  ViewPlugin,
  drawSelection,
  keymap,
  highlightActiveLine
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  syntaxHighlighting,
  HighlightStyle
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { smoothCursor } from './smoothCursor';
import './smoothCursor.css';

export const defaultContent = `# Welcome

This is a barebones Typora-like editor.

Type **bold**, *italic*, \`code\`, or a [link](https://example.com) and move the cursor away — the markup hides, like Typora.

## Try me

- Click a line to reveal its raw markdown.
- Headings get bigger as the \`#\` markers hide.
- Toggle **Focus** in the titlebar to dim other lines.

> A quote stays faint, code stays tinted.

Happy writing.
`;

/* Minimal syntax tint that respects the app CSS vars. */
const highlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.9em', fontWeight: '700' },
  { tag: tags.heading2, fontSize: '1.6em', fontWeight: '700' },
  { tag: tags.heading3, fontSize: '1.35em', fontWeight: '700' },
  { tag: tags.heading4, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.monospace, fontFamily: 'var(--mono)' }
]);

const typoraTheme = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--fg)'
  },
  '.cm-content': {
    fontFamily: 'var(--serif)'
  },
  '.cm-line': {
    padding: '0'
  }
});

type PendingDeco = { from: number; to: number; deco: Decoration };

/**
 * Build Typora-style live-preview decorations:
 * - ATX headings get size classes; `#` markers hide when the line is unfocused.
 * - Emphasis / strikethrough / code markers and link chrome hide on unfocused lines.
 * - Inline code inner text gets a tint.
 * Focused (active) lines are left untouched so raw markdown is editable.
 */
function buildLiveDecorations(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const activeLines = new Set<number>();
  for (const range of view.state.selection.ranges) {
    const a = doc.lineAt(range.anchor).number;
    const b = doc.lineAt(range.head).number;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    for (let i = lo; i <= hi; i++) activeLines.add(i);
  }

  const pending: PendingDeco[] = [];

  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    const text = line.text;
    if (!text) continue;
    const isActive = activeLines.has(ln);
    const base = line.from;

    // ATX heading: size the whole line, hide `# ` when blurred.
    const h = /^(#{1,6})\s/.exec(text);
    if (h) {
      const level = h[1].length;
      pending.push({
        from: base,
        to: base,
        deco: Decoration.line({ class: `ty-heading-${level}` })
      });
    }

    // Blockquote tint (marker itself stays visible, faint via CSS).
    if (/^\s*>\s?/.test(text)) {
      pending.push({
        from: base,
        to: base,
        deco: Decoration.line({ class: 'ty-quote' })
      });
    }

    // Active line: show raw markdown, nothing hidden.
    if (isActive) continue;

    // If this is a heading line, hide the leading `#... ` run.
    if (h) {
      pending.push({
        from: base,
        to: base + h[0].length,
        deco: Decoration.replace({})
      });
    }

    // Track spans already handled (link chrome, code spans) so the
    // generic emphasis hider doesn't eat characters inside them twice.
    const claimed: Array<[number, number]> = [];
    const isClaimed = (pos: number): boolean =>
      claimed.some(([a, b]) => pos >= a && pos < b);

    // Markdown links: [label](url) -> hide `[`, `](`, `)`, keep label.
    const linkRe = /\[([^\]]*)\]\([^)]*\)/g;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(text)) !== null) {
      const start = base + m.index;
      const full = m[0];
      const closeBracket = full.indexOf(']');
      const openParen = full.indexOf('(', closeBracket);
      if (closeBracket < 0 || openParen < 0) continue;
      // `[`
      pending.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
      // `](`
      pending.push({
        from: start + closeBracket,
        to: start + openParen + 1,
        deco: Decoration.replace({})
      });
      // `)`
      pending.push({
        from: start + full.length - 1,
        to: start + full.length,
        deco: Decoration.replace({})
      });
      claimed.push([start, start + full.length]);
    }

    // Inline code: `code` -> hide backticks, tint inner text.
    const codeRe = /`([^`]+?)`/g;
    while ((m = codeRe.exec(text)) !== null) {
      const start = base + m.index;
      if (isClaimed(start)) continue;
      pending.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
      pending.push({
        from: start + m[0].length - 1,
        to: start + m[0].length,
        deco: Decoration.replace({})
      });
      pending.push({
        from: start + 1,
        to: start + m[0].length - 1,
        deco: Decoration.mark({ class: 'ty-code' })
      });
      claimed.push([start, start + m[0].length]);
    }

    // Emphasis / strikethrough markers.
    const emphRe = /(\*\*|__|\*|_|~~)/g;
    while ((m = emphRe.exec(text)) !== null) {
      const pos = base + m.index;
      if (isClaimed(pos)) continue;
      pending.push({
        from: pos,
        to: pos + m[0].length,
        deco: Decoration.replace({})
      });
    }
  }

  // RangeSetBuilder requires strictly ordered additions.
  pending.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const p of pending) builder.add(p.from, p.to, p.deco);
  return builder.finish();
}

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLiveDecorations(view);
    }
    update(update: {
      docChanged: boolean;
      selectionSet: boolean;
      viewportChanged: boolean;
      view: EditorView;
    }): void {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildLiveDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations
  }
);

export interface CreateEditorOptions {
  initialDoc?: string;
  onChange?: (text: string) => void;
}

export function createEditor(
  parent: HTMLElement,
  options: CreateEditorOptions = {}
): EditorView {
  const { initialDoc = defaultContent, onChange } = options;

  const onUpdate: Extension = EditorView.updateListener.of((update) => {
    if (update.docChanged && onChange) {
      onChange(update.state.doc.toString());
    }
  });

  const state = EditorState.create({
    doc: initialDoc,
    extensions: [
      keymap.of([...defaultKeymap, ...historyKeymap]),
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      highlightActiveLine(),
      markdown(),
      syntaxHighlighting(highlight),
      typoraTheme,
      livePreview,
      smoothCursor(),
      onUpdate
    ]
  });

  return new EditorView({ state, parent });
}

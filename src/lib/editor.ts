import {
  EditorState,
  type Extension
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  keymap,
  highlightActiveLine
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  syntaxHighlighting,
  HighlightStyle
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { smoothCursor } from '../editor/cursor/smoothCursor';
import { formatKeymap } from '../editor/extensions/format';
import { taskToggle } from '../editor/extensions/taskToggle';
import { livePreview, type LiveRenderOptions } from '../editor/livePreview';
import '../editor/cursor/caret.css';

export const defaultContent = `# Welcome

This is a barebones Typora-like editor.

Type **bold**, *italic*, \`code\`, or a [link](https://example.com) and move the cursor away — the markup hides, like Typora.

## Try me

- Click a line to reveal its raw markdown.
- Headings get bigger as the \`#\` markers hide.
- Toggle **Focus** in the titlebar to dim other lines.

\`\`\`ts
const hello = (name: string) => \`hi \${name}\`;
\`\`\`

---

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
    // `inherit` keeps typography owned by src/styles/editor.css; setting a
    // family here outranked the CSS and silently kept the body serif.
    fontFamily: 'inherit'
  },
  '.cm-line': {
    padding: '0'
  }
});

export interface CreateEditorOptions {
  initialDoc?: string;
  onChange?: (text: string) => void;
  /** Resolve a markdown image src (often relative) to a webview-loadable URL. */
  resolveImage?: (src: string) => string;
}

export function createEditor(
  parent: HTMLElement,
  options: CreateEditorOptions = {}
): EditorView {
  const { initialDoc = defaultContent, onChange, resolveImage } = options;

  const onUpdate: Extension = EditorView.updateListener.of((update) => {
    if (update.docChanged && onChange) {
      onChange(update.state.doc.toString());
    }
  });

  const liveRenderOptions: LiveRenderOptions = { resolveImage };

  const state = EditorState.create({
    doc: initialDoc,
    extensions: [
      formatKeymap,
      taskToggle,
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      highlightActiveLine(),
      markdown(),
      syntaxHighlighting(highlight),
      typoraTheme,
      livePreview(liveRenderOptions),
      smoothCursor(),
      onUpdate
    ]
  });

  return new EditorView({ state, parent });
}

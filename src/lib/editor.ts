import {
  EditorState,
  type Extension
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  keymap,
  highlightActiveLine,
  type Command
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  searchKeymap
} from '@codemirror/search';
import {
  syntaxHighlighting,
  HighlightStyle
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { smoothCursor } from '../editor/cursor/smoothCursor';
import {
  formatKeymap,
  insertLink as insertLinkCommand,
  setHeading as setHeadingCommand,
  toggleBold as toggleBoldCommand,
  toggleCode as toggleCodeCommand,
  toggleItalic as toggleItalicCommand,
  toggleStrike as toggleStrikeCommand
} from '../editor/extensions/format';
import { taskToggle } from '../editor/extensions/taskToggle';
import { listEditing } from '../editor/extensions/listEnter';
import { openExternalUrl } from '../files';
import { linkClick } from '../editor/extensions/linkClick';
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

/* Minimal syntax tint that respects the app CSS vars.
   Headings are intentionally absent: their scale comes from the
   `.ty-heading-*` line classes, and duplicating `font-size` here multiplied
   with the CSS (2em line × 1.9em tag) into oversized text. */
const highlight = HighlightStyle.define([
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
      listEditing,
      linkClick({ openExternal: openExternalUrl }),
      keymap.of([...searchKeymap]),
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      highlightActiveLine(),
      search({ top: true }),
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

/* Search actions for the native menu. The shell stays free of CodeMirror
   imports, so it calls these instead (see App.svelte `menu-find*`). */
export function openFind(view: EditorView): void {
  openSearchPanel(view);
}

export function findNextMatch(view: EditorView): boolean {
  return findNext(view);
}

export function findPreviousMatch(view: EditorView): boolean {
  return findPrevious(view);
}

/* Format actions for the native Format menu. They take an EditorView so the
   shell never imports CodeMirror commands directly. */
function runFormat(view: EditorView, command: Command): void {
  command(view);
}

export function formatBold(view: EditorView): void {
  runFormat(view, toggleBoldCommand);
}

export function formatItalic(view: EditorView): void {
  runFormat(view, toggleItalicCommand);
}

export function formatStrike(view: EditorView): void {
  runFormat(view, toggleStrikeCommand);
}

export function formatCode(view: EditorView): void {
  runFormat(view, toggleCodeCommand);
}

export function formatLink(view: EditorView): void {
  runFormat(view, insertLinkCommand);
}

export function formatHeading(
  view: EditorView,
  level: 0 | 1 | 2 | 3 | 4 | 5 | 6
): void {
  runFormat(view, setHeadingCommand(level));
}

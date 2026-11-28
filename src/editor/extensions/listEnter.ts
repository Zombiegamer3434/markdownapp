/**
 * List editing helpers.
 *
 * The stock markdown keymap continues a list even when the caret's item is
 * empty, which strands a fresh item (and, when nested, a line holding only
 * indentation). `markdown()` installs that binding at `Prec.high`, so this
 * module claims Enter at `Prec.highest` and only handles the empty item:
 *
 * - an indented empty item loses exactly one nesting step and keeps its marker
 * - an outermost empty item loses its marker and becomes a blank line
 * - every other line returns false, leaving normal continuation (task items,
 *   ordered renumbering, blockquote checks) to CodeMirror
 *
 * It also reserves a fixed column for ordered markers. The live-preview rule
 * leaves ordered markers in the source, so without a fixed width a `10.` item
 * pushes its text one digit to the right of a `1.` item.
 */
import {
  EditorSelection,
  Prec,
  type EditorState,
  type Extension
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type Command,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view';
import {
  FENCE_CLOSE_RE,
  FENCE_OPEN_RE,
  ORDERED_RE
} from '../livePreview/context';

/** `- `, `* `, `+ ` with nothing after the marker. */
const EMPTY_BULLET_RE = /^([ \t]*)([-*+])([ \t]+)$/;
/** `1. ` / `1) ` with nothing after the marker. */
const EMPTY_ORDERED_RE = /^([ \t]*)(\d{1,9}[.)])([ \t]+)$/;
/** `- [ ] ` / `- [x] ` with no content, including no trailing space. */
const EMPTY_TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\]([ \t]*)$/;

/** Any list marker at the start of a line, used only for indent-step probing. */
const ANY_LIST_RE = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;

const INDENT_SCAN_LINES = 100;
const DEFAULT_INDENT_STEP = 2;

/**
 * Every line inside a fenced code block, delimiters included. A line scan (the
 * same grammar the preview uses) is reliable beyond the parsed viewport, unlike
 * a partially-built syntax tree.
 */
function fencedLines(state: EditorState): Set<number> {
  const fences = new Set<number>();
  let open: { char: string; length: number } | null = null;

  for (let ln = 1; ln <= state.doc.lines; ln++) {
    const text = state.doc.line(ln).text;

    if (!open) {
      const match = FENCE_OPEN_RE.exec(text);
      if (!match) continue;
      // Backtick fences may not contain a backtick in their info string.
      if (match[2][0] === '`' && match[3].includes('`')) continue;
      open = { char: match[2][0], length: match[2].length };
      fences.add(ln);
      continue;
    }

    const close = FENCE_CLOSE_RE.exec(text);
    if (close && close[1][0] === open.char && close[1].length >= open.length) {
      open = null;
    }
    fences.add(ln);
  }

  return fences;
}

/**
 * Indentation of every neighbouring list line. The nearest smaller value is
 * the item's enclosing level, which is the true step for both `-` lists
 * (2 spaces) and `1.` lists (3 spaces), without hard-coding either.
 */
function nearbyListIndents(
  state: EditorState,
  lineNumber: number,
  fences: Set<number>
): number[] {
  const doc = state.doc;
  const lo = Math.max(1, lineNumber - INDENT_SCAN_LINES);
  const hi = Math.min(doc.lines, lineNumber + INDENT_SCAN_LINES);
  const indents: number[] = [];
  for (let ln = lo; ln <= hi; ln++) {
    if (ln === lineNumber) continue;
    const match = ANY_LIST_RE.exec(doc.line(ln).text);
    // A `- ` row inside a fence is code, not a nesting level.
    if (match && !fences.has(ln)) indents.push(match[1].length);
  }
  return indents;
}

/**
 * Remove one nesting step. A tab is a step on its own; for spaces we walk out
 * to the nearest shallower list line, so ordered (`1. ` = 3 spaces) and bullet
 * (`- ` = 2 spaces) lists each de-nest by their own unit. With no shallower
 * neighbour to learn from, the documented two-space default applies.
 */
function deNestIndent(
  state: EditorState,
  indent: string,
  lineNumber: number,
  fences: Set<number>
): string {
  if (indent.length === 0) return '';

  if (indent.includes('\t')) {
    const cut = indent.lastIndexOf('\t');
    return indent.slice(0, cut) + indent.slice(cut + 1);
  }

  const indents = nearbyListIndents(state, lineNumber, fences);
  let parent = -1;
  for (const n of indents) {
    if (n < indent.length && n > parent) parent = n;
  }

  const step = parent >= 0 ? indent.length - parent : DEFAULT_INDENT_STEP;
  return indent.slice(0, Math.max(0, indent.length - step));
}

/**
 * Replacement text for an empty list item, or null when the line is not one.
 * Text is normalised to one trailing space after the marker so the result is
 * still a valid, editable empty item.
 */
function emptyItemReplacement(
  state: EditorState,
  lineNumber: number,
  text: string,
  fences: Set<number>
): string | null {
  const task = EMPTY_TASK_RE.exec(text);
  if (task) {
    const indent = deNestIndent(state, task[1], lineNumber, fences);
    if (indent.length === 0 && task[1].length === 0) return '';
    return `${indent}${task[2]} [${task[4]}] `;
  }

  const bullet = EMPTY_BULLET_RE.exec(text);
  if (bullet) {
    const indent = deNestIndent(state, bullet[1], lineNumber, fences);
    if (indent.length === 0 && bullet[1].length === 0) return '';
    return `${indent}${bullet[2]} `;
  }

  const ordered = EMPTY_ORDERED_RE.exec(text);
  if (ordered) {
    const indent = deNestIndent(state, ordered[1], lineNumber, fences);
    if (indent.length === 0 && ordered[1].length === 0) return '';
    return `${indent}${ordered[2]} `;
  }

  return null;
}

/**
 * A de-nest/exit is only one line edit, so a single transaction covers each
 * caret and one undo step reverts the whole Enter.
 */
const listEnter: Command = ({ state, dispatch }) => {
  if (state.readOnly) return false;

  const ranges = state.selection.ranges;
  if (ranges.length === 0 || ranges.some((range) => !range.empty)) return false;

  const fences = fencedLines(state);
  const plans = new Map<number, string>();
  for (const range of ranges) {
    const line = state.doc.lineAt(range.head);
    if (plans.has(line.number)) return false;
    if (fences.has(line.number)) return false;
    const replacement = emptyItemReplacement(state, line.number, line.text, fences);
    if (replacement === null) return false;
    plans.set(line.number, replacement);
  }

  const spec = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const replacement = plans.get(line.number);
    if (replacement === undefined) return { range };
    return {
      changes: { from: line.from, to: line.to, insert: replacement },
      range: EditorSelection.cursor(line.from + replacement.length)
    };
  });

  dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Wrap `1.`/`1)` markers so every ordered item's text starts in one column. */
function buildOrderedMarkerColumns(state: EditorState): DecorationSet {
  const fences = fencedLines(state);
  const marks: Array<{ from: number; to: number; deco: Decoration }> = [];
  for (let ln = 1; ln <= state.doc.lines; ln++) {
    const line = state.doc.line(ln);
    const match = ORDERED_RE.exec(line.text);
    if (!match) continue;
    if (fences.has(ln)) continue;
    marks.push({
      from: line.from + match[1].length,
      to: line.from + match[0].length,
      deco: Decoration.mark({ class: 'ty-ordered-marker' })
    });
  }
  return Decoration.set(
    marks.map((mark) => mark.deco.range(mark.from, mark.to)),
    true
  );
}

const orderedMarkerColumns = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildOrderedMarkerColumns(view.state);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged) {
        this.decorations = buildOrderedMarkerColumns(update.state);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
);

export const listEditing: Extension = [
  Prec.highest(keymap.of([{ key: 'Enter', run: listEnter }])),
  orderedMarkerColumns
];

/**
 * Markdown formatting commands.
 *
 * Each command is toggle-aware and works on the whole selection at once:
 * wrapping a multi-line selection with a single marker pair keeps the inner
 * newlines untouched, so markdown stays valid (per-line wrapping would emit
 * unbalanced markers).
 */

import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type SelectionRange
} from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';

/**
 * True when `from`/`to` is surrounded by exactly one `marker` pair.
 *
 * For single-character markers the outer characters must not be the same
 * character: selecting `word` inside `**word**` is bold, not italic, and
 * Mod-i must not peel one `*` from each side and leave `*word*`.
 */
function isWrapped(
  state: EditorState,
  from: number,
  to: number,
  marker: string
): boolean {
  const open = from - marker.length;
  const close = to + marker.length;
  if (open < 0 || close > state.doc.length) return false;
  if (state.sliceDoc(open, from) !== marker) return false;
  if (state.sliceDoc(to, close) !== marker) return false;

  if (marker.length === 1) {
    const ch = marker;
    if (state.sliceDoc(open - 1, open) === ch) return false;
    if (state.sliceDoc(close, close + 1) === ch) return false;
  }

  return true;
}

/**
 * Build a command that inserts `marker` around the selection, or removes the
 * surrounding marker pair when it is already there.
 */
function toggleMark(marker: string): Command {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;

    const spec = state.changeByRange(
      (range): { changes: ChangeSpec[]; range: SelectionRange } => {
        const { from, to } = range;

        if (isWrapped(state, from, to, marker)) {
          return {
            changes: [
              { from: from - marker.length, to: from },
              { from: to, to: to + marker.length }
            ],
            range: range.empty
              ? EditorSelection.cursor(from - marker.length)
              : EditorSelection.range(from - marker.length, to - marker.length)
          };
        }

        return {
          changes: wrapChanges(from, to, marker),
          range: range.empty
            ? EditorSelection.cursor(from + marker.length)
            : EditorSelection.range(from + marker.length, to + marker.length)
        };
      }
    );

    dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input.format' }));
    return true;
  };
}

/** Marker insertion changes: an empty pair at an empty range, otherwise a pair around it. */
function wrapChanges(from: number, to: number, marker: string): ChangeSpec[] {
  if (from === to) {
    return [{ from, insert: marker + marker }];
  }
  return [
    { from, insert: marker },
    { from: to, insert: marker }
  ];
}

const URL_RE = /^(?:(?:https?|ftp):\/\/|mailto:|www\.)\S+$/i;

/**
 * `Mod-k` link command.
 *
 * - URL selection becomes `[text](url)` with the placeholder selected, so
 *   typing immediately replaces it.
 * - Other selections become `[text]()` with the caret between the parens.
 * - An empty selection inserts `[]()` with the caret between the brackets.
 */
const insertLink: Command = ({ state, dispatch }) => {
  if (state.readOnly) return false;

  const spec = state.changeByRange((range) => {
    const { from, to } = range;

    if (range.empty) {
      return {
        changes: { from, insert: '[]()' },
        range: EditorSelection.cursor(from + 1)
      };
    }

    const text = state.sliceDoc(from, to);
    if (URL_RE.test(text)) {
      return {
        changes: { from, to, insert: `[text](${text})` },
        range: EditorSelection.range(from + 1, from + 5)
      };
    }

    return {
      changes: [
        { from, insert: '[' },
        { from: to, insert: ']()' }
      ],
      // The opening bracket shifts the original `to` by one, then `](` adds
      // two more characters, so the caret lands between the parens.
      range: EditorSelection.cursor(to + 3)
    };
  });

  dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input.format' }));
  return true;
};

/** Markdown shortcut keymap. Install before the default keymaps for precedence. */
export const formatKeymap: Extension = keymap.of([
  { key: 'Mod-b', run: toggleMark('**') },
  { key: 'Mod-i', run: toggleMark('*') },
  { key: 'Mod-e', run: toggleMark('`') },
  { key: 'Mod-Shift-x', run: toggleMark('~~') },
  { key: 'Mod-k', run: insertLink }
]);

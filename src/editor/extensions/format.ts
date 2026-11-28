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
export const insertLink: Command = ({ state, dispatch }) => {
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

/** Marker toggles shared by the keymap and the native Format menu. */
export const toggleBold: Command = toggleMark('**');
export const toggleItalic: Command = toggleMark('*');
export const toggleStrike: Command = toggleMark('~~');
export const toggleCode: Command = toggleMark('`');

/** ATX heading prefix. CommonMark requires whitespace (or end of line) after it. */
const HEADING_RE = /^(#{1,6})(?=[ \t]|$)[ \t]*/;

/**
 * Rewrite the leading `#`s of every selected line to `level`, or strip them
 * for `0` (paragraph). One transaction covers all touched lines, so a menu
 * pick is a single undo step.
 */
export function setHeading(level: 0 | 1 | 2 | 3 | 4 | 5 | 6): Command {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;

    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();

    for (const range of state.selection.ranges) {
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.to).number;
      for (let number = first; number <= last; number++) {
        // A multi-range selection can cover the same line twice.
        if (seen.has(number)) continue;
        seen.add(number);

        const line = state.doc.line(number);
        const match = HEADING_RE.exec(line.text);
        const current = match ? match[1].length : 0;
        if (current === level) continue;

        // Replace only the existing marker prefix (or insert one at the line
        // start); the rest of the line is left untouched.
        const prefixLength = match?.[0].length ?? 0;
        const insert = level === 0 ? '' : `${'#'.repeat(level)} `;
        changes.push({
          from: line.from,
          to: line.from + prefixLength,
          insert
        });
      }
    }

    if (changes.length === 0) return false;
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'input.format' }));
    return true;
  };
}

/** Markdown shortcut keymap. Install before the default keymaps for precedence. */
export const formatKeymap: Extension = keymap.of([
  { key: 'Mod-b', run: toggleBold },
  { key: 'Mod-i', run: toggleItalic },
  { key: 'Mod-e', run: toggleCode },
  { key: 'Mod-Shift-x', run: toggleStrike },
  { key: 'Mod-k', run: insertLink },
  // Mirror the native Format menu so headings/paragraph also work where the
  // menu accelerator is not delivered (browser dev, non-macOS builds).
  { key: 'Mod-1', run: setHeading(1) },
  { key: 'Mod-2', run: setHeading(2) },
  { key: 'Mod-3', run: setHeading(3) },
  { key: 'Mod-4', run: setHeading(4) },
  { key: 'Mod-5', run: setHeading(5) },
  { key: 'Mod-6', run: setHeading(6) },
  { key: 'Mod-Alt-0', run: setHeading(0) }
]);

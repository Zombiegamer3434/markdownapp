/**
 * Click/keyboard toggling for GFM task list items.
 *
 * A task's checkbox is a CSS glyph in the line gutter (`.ty-task::before`), so
 * there is no DOM node to attach a click handler to. Instead we hit-test the
 * first ~2.2em of the clicked line: that is the gutter, while clicks further
 * right fall through to CodeMirror's normal caret placement.
 */

import { type EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, type Command } from '@codemirror/view';
import { TASK_RE } from '../livePreview/context';

/** Width of the clickable gutter, in ems, measured from the line's left edge. */
const GUTTER_EM = 2.2;

interface TaskChange {
  from: number;
  to: number;
  insert: string;
}

/** Flip the `[ ]` / `[x]` box on one line, or null when it is not a task. */
function taskChange(state: EditorState, lineNumber: number): TaskChange | null {
  const line = state.doc.line(lineNumber);
  const task = TASK_RE.exec(line.text);
  if (!task) return null;

  // TASK_RE's leading captures put `[` right after indent + marker + spaces.
  const box = line.from + task[1].length + task[2].length + task[3].length + 1;
  return {
    from: box,
    to: box + 1,
    insert: task[4] === ' ' ? 'x' : ' '
  };
}

function toggleLine(view: EditorView, lineNumber: number): boolean {
  const change = taskChange(view.state, lineNumber);
  if (!change) return false;
  view.dispatch({
    changes: change,
    userEvent: 'input.task'
  });
  return true;
}

/** Line number under a gutter click, via the line element CodeMirror rendered. */
function clickedLine(view: EditorView, event: MouseEvent): number | null {
  if (event.button !== 0) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;

  const el = target.closest('.cm-line');
  if (!(el instanceof HTMLElement)) return null;

  const rect = el.getBoundingClientRect();
  if (event.clientY < rect.top || event.clientY > rect.bottom) return null;

  const fontSize = Number.parseFloat(getComputedStyle(el).fontSize) || 16;
  if (event.clientX > rect.left + fontSize * GUTTER_EM) return null;

  try {
    return view.state.doc.lineAt(view.posAtDOM(el, 0)).number;
  } catch {
    return null;
  }
}

const toggleCurrentTask: Command = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const line = state.doc.lineAt(state.selection.main.head);
  const change = taskChange(state, line.number);
  if (!change) return false;
  dispatch(state.update({ changes: change, userEvent: 'input.task' }));
  return true;
};

/** Click the gutter (or press Mod-Enter) to flip a task checkbox. */
export const taskToggle: Extension = [
  keymap.of([{ key: 'Mod-Enter', run: toggleCurrentTask }]),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (view.state.readOnly) return false;
      const lineNumber = clickedLine(view, event);
      if (lineNumber === null) return false;
      // Only claim the event when the line actually is a task; otherwise
      // let the click place the caret normally.
      return toggleLine(view, lineNumber);
    }
  })
];

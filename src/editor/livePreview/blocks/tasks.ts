import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  TASK_RE,
  claimSpan,
  lineDeco,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Task list items subsumes bullets: the marker becomes a gutter glyph and
 * checked items get their own class.
 */
export function buildTasks(line: Line, ctx: LineContext): PendingDeco[] {
  const task = TASK_RE.exec(line.text);
  if (!task) return [];

  const indent = task[1].length;
  const checked = task[4].toLowerCase() === 'x';
  const end = line.from + task[0].length;

  claimSpan(ctx, line.from, end);

  return [
    lineDeco(checked ? 'ty-task ty-task-done' : 'ty-task', line.from, indent),
    {
      from: line.from,
      to: end,
      deco: Decoration.replace({})
    }
  ];
}

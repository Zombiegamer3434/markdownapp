import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  EMPHASIS_RE,
  matchStart,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/** Emphasis / strikethrough markers (`**`, `__`, `*`, `_`, `~~`) hide. */
export function buildEmphasis(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(EMPHASIS_RE)) {
    const start = matchStart(line, m);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    out.push({
      from: start,
      to: end,
      deco: Decoration.replace({})
    });
  }

  return out;
}

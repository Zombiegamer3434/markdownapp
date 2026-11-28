import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  INLINE_CODE_RE,
  claimSpan,
  matchStart,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/** Inline code: `` `code` `` hides the backticks and tints the inner text. */
export function buildCode(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(INLINE_CODE_RE)) {
    const start = matchStart(line, m);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    out.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
    out.push({
      from: end - 1,
      to: end,
      deco: Decoration.replace({})
    });
    out.push({
      from: start + 1,
      to: end - 1,
      deco: Decoration.mark({ class: 'ty-code' })
    });
    claimSpan(ctx, start, end);
  }

  return out;
}

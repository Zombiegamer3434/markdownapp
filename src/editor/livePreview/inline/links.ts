import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  LINK_RE,
  claimSpan,
  matchStart,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/** Markdown links: `[label](url)` hides the brackets/parens, keeps the label. */
export function buildLinks(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(LINK_RE)) {
    const start = matchStart(line, m);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    const full = m[0];
    const closeBracket = full.indexOf(']');
    const openParen = full.indexOf('(', closeBracket);
    if (closeBracket < 0 || openParen < 0) continue;

    out.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
    out.push({
      from: start + closeBracket,
      to: start + openParen + 1,
      deco: Decoration.replace({})
    });
    out.push({
      from: end - 1,
      to: end,
      deco: Decoration.replace({})
    });
    claimSpan(ctx, start, end);
  }

  return out;
}

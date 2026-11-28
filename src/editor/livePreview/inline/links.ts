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
    if (closeBracket < 0) continue;

    // Collapse `[` … `](url)` down to the bare label: hide the opening
    // bracket and everything from the closing bracket through the paren, so
    // the URL never leaks into the preview (`linkhttps://…`).
    out.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
    out.push({
      from: start + closeBracket,
      to: end,
      deco: Decoration.replace({})
    });
    // Mark the label itself so `linkClick` can hit-test the rendered span.
    if (closeBracket > 1) {
      out.push({
        from: start + 1,
        to: start + closeBracket,
        deco: Decoration.mark({ class: 'ty-link' })
      });
    }
    claimSpan(ctx, start, end);
  }

  return out;
}

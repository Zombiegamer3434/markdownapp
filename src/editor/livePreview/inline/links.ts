import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  LINK_RE,
  LINK_REF_RE,
  claimSpan,
  isEscaped,
  overlapsClaimed,
  resolveReference,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Collapse `[label](url)` down to the bare label: hide the opening bracket and
 * the `](url)` chrome so the URL never leaks into the preview, and mark the
 * label so `linkClick` can hit-test the rendered span.
 */
function linkDeco(
  start: number,
  labelLength: number,
  spanEnd: number
): PendingDeco[] {
  const out: PendingDeco[] = [
    { from: start, to: start + 1, deco: Decoration.replace({}) }
  ];
  const labelEnd = start + 1 + labelLength;
  out.push({ from: labelEnd, to: spanEnd, deco: Decoration.replace({}) });
  if (labelLength > 0) {
    out.push({
      from: start + 1,
      to: labelEnd,
      deco: Decoration.mark({ class: 'ty-link' })
    });
  }
  return out;
}

/** Markdown links: `[label](url)`, `[label][id]` and `[label][]`. */
export function buildLinks(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(LINK_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    if (isEscaped(ctx, start)) continue;
    // An escape inside the label is part of the label, not a competing rule.
    if (overlapsClaimed(ctx, start, end, ['escape'])) continue;

    out.push(...linkDeco(start, m[1].length, end));
    claimSpan(ctx, start, end, 'link');
  }

  for (const m of line.text.matchAll(LINK_REF_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    if (isEscaped(ctx, start)) continue;
    if (overlapsClaimed(ctx, start, end, ['escape'])) continue;
    if (!resolveReference(ctx, m[1], m[2])) continue;

    out.push(...linkDeco(start, m[1].length, end));
    claimSpan(ctx, start, end, 'link');
  }

  return out;
}

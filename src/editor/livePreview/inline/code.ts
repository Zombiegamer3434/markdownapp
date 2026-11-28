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

/** Odd number of backslashes immediately before `index` escapes it. */
function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

/** Inline code: `` `code` `` hides the backticks and tints the inner text. */
export function buildCode(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];
  const text = line.text;

  for (const m of text.matchAll(INLINE_CODE_RE)) {
    const start = matchStart(line, m);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    // `\`` is a literal backtick, not a code delimiter. Escapes run after
    // code, so check the raw text here instead of looking for a claim.
    const openAt = m.index ?? 0;
    const closeAt = openAt + m[0].length - m[1].length;
    if (isEscapedAt(text, openAt) || isEscapedAt(text, closeAt)) continue;

    // `INLINE_CODE_RE` only matches when opener and closer are runs of the
    // same length; hide the whole run, not just one backtick.
    const ticks = m[1].length;
    out.push({ from: start, to: start + ticks, deco: Decoration.replace({}) });
    out.push({
      from: end - ticks,
      to: end,
      deco: Decoration.replace({})
    });
    out.push({
      from: start + ticks,
      to: end - ticks,
      deco: Decoration.mark({ class: 'ty-code' })
    });
    claimSpan(ctx, start, end, 'code');
  }

  return out;
}

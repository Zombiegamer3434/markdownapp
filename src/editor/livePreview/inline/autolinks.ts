import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  claimSpan,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * markdown-it runs with `linkify` on: a bare URL is a link even without
 * `[label](url)` syntax. CommonMark's `<https://…>` autolink is handled too.
 *
 * Only the URL text is marked; punctuation that belongs to the sentence is
 * trimmed the way linkify does it.
 */
const ANGLE_AUTOLINK_RE = /<((?:https?:\/\/)[^\s<>]+)>/g;
const BARE_AUTOLINK_RE = /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`]+/g;

/** Drop trailing sentence punctuation, and an unbalanced closing paren. */
function trimUrl(raw: string): string {
  let url = raw;
  while (/[.,;:!?'"]$/.test(url)) url = url.slice(0, -1);
  while (
    url.endsWith(')') &&
    (url.match(/\)/g)?.length ?? 0) > (url.match(/\(/g)?.length ?? 0)
  ) {
    url = url.slice(0, -1);
  }
  return url;
}

export function buildAutolinks(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(ANGLE_AUTOLINK_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    // Hide the angle brackets, keep the URL as the clickable label.
    out.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
    out.push({ from: end - 1, to: end, deco: Decoration.replace({}) });
    if (end - 1 > start + 1) {
      out.push({
        from: start + 1,
        to: end - 1,
        deco: Decoration.mark({ class: 'ty-link' })
      });
    }
    claimSpan(ctx, start, end, 'link');
  }

  for (const m of line.text.matchAll(BARE_AUTOLINK_RE)) {
    const raw = trimUrl(m[0]);
    if (raw.length <= 4) continue;

    const start = line.from + (m.index ?? 0);
    const end = start + raw.length;
    if (overlapsClaimed(ctx, start, end)) continue;

    out.push({
      from: start,
      to: end,
      deco: Decoration.mark({ class: 'ty-link' })
    });
    claimSpan(ctx, start, end, 'link');
  }

  return out;
}

import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  claimSpan,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Backslash escapes: `\*`, `\_`, `` \` ``, `\<` … show the literal character
 * and drop the backslash. The escape claim also covers the escaped character
 * so every later rule (emphasis, HTML, entities, plugins, typographer) treats
 * it as plain text.
 */
const ESCAPE_RE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;

export function buildEscapes(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(ESCAPE_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    // A backslash inside inline code is literal; code spans run first.
    if (overlapsClaimed(ctx, start, end)) continue;

    out.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
    claimSpan(ctx, start, end, 'escape');
  }

  return out;
}

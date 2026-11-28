import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  QUOTE_RE,
  claimSpan,
  lineDeco,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Blockquote tint. The marker hides on preview lines so the row reads as a
 * quote; the caret's line keeps `>` visible so it stays editable.
 */
export function buildQuotes(line: Line, ctx: LineContext): PendingDeco[] {
  const match = QUOTE_RE.exec(line.text);
  if (!match) return [];

  const out: PendingDeco[] = [lineDeco('ty-quote', line.from)];
  if (!ctx.active) {
    const end = line.from + match[0].length;
    out.push({ from: line.from, to: end, deco: Decoration.replace({}) });
    claimSpan(ctx, line.from, end);
  }
  return out;
}

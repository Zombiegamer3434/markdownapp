import { type Line } from '@codemirror/state';
import { QUOTE_RE, lineDeco, type LineContext, type PendingDeco } from '../context';

/** Blockquote tint (the marker itself stays visible, faint via CSS). */
export function buildQuotes(line: Line, ctx: LineContext): PendingDeco[] {
  if (!QUOTE_RE.test(line.text)) return [];
  return [lineDeco('ty-quote', line.from)];
}

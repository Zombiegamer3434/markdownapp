import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Hard breaks: two (or more) trailing spaces, or a trailing backslash.
 *
 * CodeMirror already starts a new row at the source newline, so the visual
 * break exists; only the marker itself must disappear. A *soft* break (single
 * newline) needs no decoration either — the row is already there — which is
 * why paragraphs keep their source line structure in live preview.
 */
export function buildHardBreak(line: Line, ctx: LineContext): PendingDeco[] {
  const text = line.text;
  if (text.length === 0) return [];

  // Trailing backslash: odd count means a real hard break (an even count is
  // an escaped backslash and is handled by the escape rule).
  let slashes = 0;
  for (let i = text.length - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  if (slashes % 2 === 1) {
    const at = line.from + text.length - 1;
    if (!overlapsClaimed(ctx, at, at + 1)) {
      return [{ from: at, to: at + 1, deco: Decoration.replace({}) }];
    }
    return [];
  }

  const trailing = /[ \t]{2,}$/.exec(text);
  if (!trailing) return [];
  const start = line.from + trailing.index;
  if (overlapsClaimed(ctx, start, line.to)) return [];
  return [
    {
      from: start,
      to: line.to,
      deco: Decoration.replace({})
    }
  ];
}

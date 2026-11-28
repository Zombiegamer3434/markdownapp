import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  BULLET_RE,
  ORDERED_RE,
  TASK_RE,
  claimSpan,
  lineDeco,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Bullets hide their marker and render as a gutter glyph; ordered markers stay
 * visible but get a hanging gutter so wrapped text lines up. Task items are
 * handled by the tasks rule and must be left alone here.
 */
export function buildLists(line: Line, ctx: LineContext): PendingDeco[] {
  if (TASK_RE.test(line.text)) return [];

  const bullet = BULLET_RE.exec(line.text);
  const ordered = bullet ? null : ORDERED_RE.exec(line.text);
  const out: PendingDeco[] = [];

  if (bullet) {
    const indent = bullet[1].length;
    const end = line.from + bullet[0].length;
    out.push(lineDeco('ty-list', line.from, indent));
    out.push({
      from: line.from,
      to: end,
      deco: Decoration.replace({})
    });
    claimSpan(ctx, line.from, end);
  } else if (ordered) {
    const indent = ordered[1].length;
    out.push(lineDeco('ty-ordered', line.from, indent));
    if (indent > 0) {
      // Hide only the leading indent; the `1.` marker stays visible.
      out.push({
        from: line.from,
        to: line.from + indent,
        deco: Decoration.replace({})
      });
      claimSpan(ctx, line.from, line.from + indent);
    }
  }

  return out;
}

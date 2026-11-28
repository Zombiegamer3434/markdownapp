import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import { lineDeco, type FenceLineContext, type PendingDeco } from '../context';

/**
 * Fenced code: hide both delimiter rows while they are not being edited; the
 * code rows themselves share one surface and mark the first/last row.
 *
 * Content rows keep their class even while active: dropping it made the caret
 * row lose its background/padding/line-height, splitting the block in two.
 * Only the delimiter rows are caret-dependent.
 */
export function buildFences(line: Line, ctx: FenceLineContext): PendingDeco[] {
  if (ctx.fence.kind === 'delimiter') {
    if (ctx.active) return [];
    if (line.text.length === 0) return [];
    return [
      lineDeco('ty-fence', line.from),
      {
        from: line.from,
        to: line.to,
        deco: Decoration.replace({})
      }
    ];
  }

  let cls = 'ty-codeblock';
  if (ctx.fence.first) cls += ' ty-codeblock-first';
  if (ctx.fence.last) cls += ' ty-codeblock-last';

  return [lineDeco(cls, line.from)];
}

import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import { HEADING_RE, lineDeco, type LineContext, type PendingDeco } from '../context';

/**
 * ATX headings: size the line even while active, hide the `#` markers only
 * when blurred.
 */
export function buildHeadings(line: Line, ctx: LineContext): PendingDeco[] {
  const heading = HEADING_RE.exec(line.text);
  if (!heading) return [];

  const out: PendingDeco[] = [
    lineDeco(`ty-heading-${heading[1].length}`, line.from)
  ];

  if (!ctx.active) {
    out.push({
      from: line.from,
      to: line.from + heading[0].length,
      deco: Decoration.replace({})
    });

    // ATX closing hashes (`## Title ##`) are syntax too; leaving them makes
    // the preview read `Title ##`.
    const closing = /[ \t]+#+[ \t]*$/.exec(line.text);
    if (closing && closing.index >= heading[0].length) {
      out.push({
        from: line.from + closing.index,
        to: line.to,
        deco: Decoration.replace({})
      });
    }
  }

  return out;
}

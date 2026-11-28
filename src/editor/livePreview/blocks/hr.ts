import { type Line } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import { HR_RE, type LineContext, type PendingDeco } from '../context';

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'ty-hr';
    return el;
  }
}

const hrWidget = new HrWidget();

/**
 * Thematic break: replace the whole row with an inline rule widget.
 * (`block: true` is illegal inside a ViewPlugin.)
 *
 * Ambiguity note: CommonMark reads `text` + a following `---` line as a setext
 * H2, not a thematic break. We deliberately keep the HR interpretation (which
 * matches Typora's editing behaviour and what users expect when typing `---`),
 * so setext headings are not supported. `verify-inline.mjs` pins this choice;
 * changing it is a product decision, not a bug fix.
 */
export function buildHr(line: Line, ctx: LineContext): PendingDeco[] {
  if (ctx.active || !HR_RE.test(line.text)) return [];

  return [
    {
      from: line.from,
      to: line.to,
      deco: Decoration.replace({ widget: hrWidget })
    }
  ];
}

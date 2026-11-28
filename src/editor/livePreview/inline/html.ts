import { type Line } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import {
  claimSpan,
  isEscaped,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Inline raw HTML, sanitized: a small whitelist of presentational tags is
 * rendered by hiding the tags and marking their content with a class. Nothing
 * from the source is ever inserted as markup/attributes, so `<script>`,
 * `onclick=` and friends can never execute.
 */

/** Inline tags we give a visual treatment (class on the content span). */
const INLINE_TAGS: Record<string, string> = {
  ins: 'ty-html-ins',
  u: 'ty-html-u',
  mark: 'ty-html-mark',
  sub: 'ty-html-sub',
  sup: 'ty-html-sup',
  code: 'ty-html-code',
  kbd: 'ty-html-kbd',
  s: 'ty-html-strike',
  del: 'ty-html-strike',
  small: 'ty-html-small',
  em: 'ty-html-em',
  i: 'ty-html-em',
  strong: 'ty-html-strong',
  b: 'ty-html-strong',
  q: 'ty-html-quote',
  span: ''
};

/** Block tags: the tag itself is syntax, the inner text stays plain. */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul'
]);

const VOID_TAGS = new Set(['br', 'hr', 'wbr']);

const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?\s*\/?>/g;

class BreakWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    return document.createElement('br');
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const breakWidget = new BreakWidget();

interface OpenTag {
  tag: string;
  tagStart: number;
  tagEnd: number;
}

/** Hide a tag's source range; `br` becomes a real line break. */
function tagDeco(
  tag: string,
  start: number,
  end: number
): PendingDeco {
  if (tag === 'br') {
    return {
      from: start,
      to: end,
      deco: Decoration.replace({ widget: breakWidget })
    };
  }
  return { from: start, to: end, deco: Decoration.replace({}) };
}

export function buildHtml(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];
  const stack: OpenTag[] = [];

  for (const m of line.text.matchAll(TAG_RE)) {
    const tag = m[1].toLowerCase();
    const known =
      Object.prototype.hasOwnProperty.call(INLINE_TAGS, tag) ||
      BLOCK_TAGS.has(tag) ||
      VOID_TAGS.has(tag);
    const styled = INLINE_TAGS[tag];
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;

    if (!known) {
      // Unknown tag: keep it as literal text (safe) but claim it so the
      // typographer/entity rules don't rewrite its attributes.
      if (isEscaped(ctx, start) || overlapsClaimed(ctx, start, end, ['escape'])) {
        continue;
      }
      claimSpan(ctx, start, end, 'html');
      continue;
    }

    if (isEscaped(ctx, start) || overlapsClaimed(ctx, start, end, ['escape'])) {
      continue;
    }

    const closing = m[0].startsWith('</');
    const selfClosing = VOID_TAGS.has(tag) || /\/>$/.test(m[0]);

    if (closing) {
      let index = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          index = i;
          break;
        }
      }
      if (index < 0) {
        // Stray closing tag: syntax only.
        out.push(tagDeco(tag, start, end));
        claimSpan(ctx, start, end, 'html');
        continue;
      }

      // Close everything nested inside the matched opener as well, so a
      // mismatched `<b><i></b></i>` still hides balanced tags.
      const open = stack[index];
      stack.splice(index);
      out.push(tagDeco(open.tag, open.tagStart, open.tagEnd));
      out.push(tagDeco(tag, start, end));
      if (styled && open.tagEnd < start) {
        out.push({
          from: open.tagEnd,
          to: start,
          deco: Decoration.mark({ class: styled })
        });
      }
      claimSpan(ctx, open.tagStart, open.tagEnd, 'html');
      claimSpan(ctx, start, end, 'html');
      continue;
    }

    if (selfClosing) {
      if (tag === 'br') out.push(tagDeco(tag, start, end));
      else out.push(tagDeco(tag, start, end));
      claimSpan(ctx, start, end, 'html');
      continue;
    }

    stack.push({ tag, tagStart: start, tagEnd: end });
  }

  // Unclosed opening tags are still HTML (markdown-it would emit them), but
  // without a same-line closer there is nothing to style. Hide the tag only.
  for (const open of stack) {
    out.push({ from: open.tagStart, to: open.tagEnd, deco: Decoration.replace({}) });
    claimSpan(ctx, open.tagStart, open.tagEnd, 'html');
  }

  return out;
}

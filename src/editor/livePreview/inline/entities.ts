import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  claimSpan,
  isEscaped,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';
import { TextWidget } from '../widgets';

/**
 * HTML entities and numeric character references (`&copy;`, `&amp;`, `&#35;`).
 *
 * markdown-it decodes the full HTML5 entity table; we ship the common
 * typographic set plus numeric references, which covers the demo and normal
 * prose. Unknown named entities stay literal instead of turning into `&name;`
 * mush.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  bull: '•',
  cent: '¢',
  copy: '©',
  deg: '°',
  divide: '÷',
  emsp: '\u2003',
  ensp: '\u2002',
  euro: '€',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  gt: '>',
  harr: '↔',
  hellip: '…',
  laquo: '«',
  larr: '←',
  ldquo: '“',
  le: '≤',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  middot: '·',
  minus: '−',
  nbsp: '\u00a0',
  ndash: '–',
  ne: '≠',
  para: '¶',
  permil: '‰',
  plusmn: '±',
  pound: '£',
  quot: '"',
  raquo: '»',
  rarr: '→',
  rdquo: '”',
  reg: '®',
  rsquo: '’',
  sect: '§',
  shy: '\u00ad',
  sup2: '²',
  sup3: '³',
  thinsp: '\u2009',
  times: '×',
  trade: '™',
  yen: '¥',
  zwj: '\u200d',
  zwnj: '\u200c'
};

const ENTITY_RE = /&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g;

function decodeEntity(raw: string): string | null {
  const body = raw.slice(1, -1);
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (!Number.isFinite(code) || code === 0 || code > 0x10ffff) return '\uFFFD';
    if (code >= 0xd800 && code <= 0xdfff) return '\uFFFD';
    return String.fromCodePoint(code);
  }
  return NAMED_ENTITIES[body] ?? null;
}

export function buildEntities(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(ENTITY_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    if (isEscaped(ctx, start)) continue;
    // Link/image labels and destinations are decoded by markdown-it too, so an
    // entity inside a link span is still safe to render.
    if (overlapsClaimed(ctx, start, end, ['link', 'image'])) continue;

    const decoded = decodeEntity(m[0]);
    if (decoded === null) continue;

    out.push({
      from: start,
      to: end,
      deco: Decoration.replace({ widget: new TextWidget(decoded) })
    });
    claimSpan(ctx, start, end);
  }

  return out;
}

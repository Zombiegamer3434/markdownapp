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
 * markdown-it's typographer replacements, matching the demo output:
 *   (c)/(r)/(tm) → ©/®/™, +- → ±
 *   .. / ... / ..... → …, but ?..... / !.... → ?.. / !..
 *   !!!!!! → !!!, ???? → ???, ,, → ,
 *   -- → –, --- → —
 *   "straight" → “curly”, 'single' → ‘single’
 *
 * Each rewritten source range is claimed so two passes never overlap. Code
 * spans, links, HTML tags and backslash escapes are already claimed/escaped
 * and stay literal.
 */
const SCOPED_ABBR_RE = /\((c|r|tm)\)/gi;
const SCOPED_ABBR: Record<string, string> = {
  c: '©',
  r: '®',
  tm: '™'
};

const isSpace = (ch: string | undefined): boolean =>
  ch === undefined || /\s/.test(ch);
const isPunct = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{P}\p{S}]/u.test(ch);
const isWord = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

function canOpenQuote(
  prev: string | undefined,
  next: string | undefined
): boolean {
  if (isSpace(next)) return false;
  if (isPunct(next) && !(isSpace(prev) || isPunct(prev))) return false;
  return true;
}

function canCloseQuote(
  prev: string | undefined,
  next: string | undefined
): boolean {
  if (isSpace(prev)) return false;
  if (isPunct(prev) && !(isSpace(next) || isPunct(next))) return false;
  return true;
}

export function buildTypography(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];
  const text = line.text;

  const replace = (from: number, to: number, value: string): boolean => {
    const start = line.from + from;
    const end = line.from + to;
    if (end <= start) return false;
    if (isEscaped(ctx, start) || overlapsClaimed(ctx, start, end)) return false;
    out.push({
      from: start,
      to: end,
      deco: Decoration.replace({ widget: new TextWidget(value) })
    });
    claimSpan(ctx, start, end);
    return true;
  };

  // Scoped abbreviations are matched anywhere in the text, including `(C)`.
  for (const m of text.matchAll(SCOPED_ABBR_RE)) {
    const value = SCOPED_ABBR[m[1].toLowerCase()];
    if (value) replace(m.index ?? 0, (m.index ?? 0) + m[0].length, value);
  }

  for (const m of text.matchAll(/\+-/g)) {
    const at = m.index ?? 0;
    replace(at, at + 2, '±');
  }

  // Order is the same as markdown-it: collapse 4+ punctuation, then ellipses
  // after ?/!, then remaining ellipses, then comma runs.
  for (const m of text.matchAll(/([!?])\1{3,}/g)) {
    const at = m.index ?? 0;
    replace(at, at + m[0].length, m[1].repeat(3));
  }
  for (const m of text.matchAll(/([?!])\.{2,}/g)) {
    const at = m.index ?? 0;
    replace(at, at + m[0].length, `${m[1]}..`);
  }
  for (const m of text.matchAll(/\.{2,}/g)) {
    const at = m.index ?? 0;
    replace(at, at + m[0].length, '…');
  }
  for (const m of text.matchAll(/,{2,}/g)) {
    const at = m.index ?? 0;
    replace(at, at + m[0].length, ',');
  }

  // Em-dash first, then en-dash. Claims make the `--` inside `---` skip.
  for (let i = 0; i + 2 < text.length; i++) {
    if (text[i] !== '-' || text[i + 1] !== '-' || text[i + 2] !== '-') continue;
    if (text[i - 1] === '-' || text[i + 3] === '-') continue;
    replace(i, i + 3, '—');
  }
  for (let i = 0; i + 1 < text.length; i++) {
    if (text[i] !== '-' || text[i + 1] !== '-') continue;
    const prev = text[i - 1];
    const next = text[i + 2];
    const spaced = isSpace(prev) && isSpace(next);
    const tight =
      !isSpace(prev) && !isSpace(next) && prev !== '-' && next !== '-';
    if (spaced || tight) replace(i, i + 2, '–');
  }

  // Smart quotes. The opener/closer bookkeeping is per line, which is enough
  // for prose; markdown-it also carries it across soft breaks.
  let doubleOpen = false;
  let singleOpen = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '"' && ch !== "'") continue;
    const pos = line.from + i;
    if (isEscaped(ctx, pos) || overlapsClaimed(ctx, pos, pos + 1)) continue;

    const prev = text[i - 1];
    const next = text[i + 1];
    let open = canOpenQuote(prev, next);
    let close = canCloseQuote(prev, next);
    if (open && close) {
      open = isPunct(prev);
      close = isPunct(next);
    }

    if (ch === "'") {
      if (isWord(prev) && isWord(next)) {
        replace(i, i + 1, '’');
      } else if (close && singleOpen) {
        replace(i, i + 1, '’');
        singleOpen = false;
      } else if (open) {
        replace(i, i + 1, '‘');
        singleOpen = true;
      } else {
        replace(i, i + 1, '’');
      }
      continue;
    }

    if (close && doubleOpen) {
      replace(i, i + 1, '”');
      doubleOpen = false;
    } else if (open) {
      replace(i, i + 1, '“');
      doubleOpen = true;
    } else {
      replace(i, i + 1, '”');
    }
  }

  return out;
}

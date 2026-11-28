import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  EMPHASIS_RE,
  claimSpan,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

/**
 * Emphasis / strikethrough markers hide only when they form a real pair.
 *
 * Hiding every marker is what made `my_file_name.md` render as `myfilename.md`
 * and `2 * 3 * 4` as `2  3  4`: those markers are literal text, not syntax.
 * Matching follows CommonMark's flanking rule closely enough for prose:
 * a delimiter can open when text follows it and close when text precedes it,
 * and `_` never works inside a word.
 */

interface Marker {
  from: number;
  to: number;
  text: string;
  canOpen: boolean;
  canClose: boolean;
}

const isSpace = (ch: string | undefined): boolean =>
  ch === undefined || /\s/.test(ch);

const isWord = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

function findMarkers(text: string): Marker[] {
  const markers: Marker[] = [];
  for (const m of text.matchAll(EMPHASIS_RE)) {
    const from = m.index ?? 0;
    const to = from + m[0].length;
    const prev = text[from - 1];
    const next = text[to];
    // `_` is only an emphasis delimiter between words boundaries.
    const wordBoundary = !m[0].startsWith('_') || (!isWord(prev) && !isWord(next));
    markers.push({
      from,
      to,
      text: m[0],
      canOpen: !isSpace(next) && (!m[0].startsWith('_') || !isWord(prev)),
      canClose: !isSpace(prev) && (!m[0].startsWith('_') || !isWord(next)) && wordBoundary
    });
  }
  return markers;
}

/** Pair openers with the nearest matching closer using a stack. */
function pairMarkers(markers: Marker[]): Array<[Marker, Marker]> {
  const openers: Marker[] = [];
  const pairs: Array<[Marker, Marker]> = [];

  for (const marker of markers) {
    if (marker.canClose) {
      let index = -1;
      for (let i = openers.length - 1; i >= 0; i--) {
        if (openers[i].text === marker.text) {
          index = i;
          break;
        }
      }
      if (index >= 0) {
        const opener = openers.splice(index, 1)[0];
        pairs.push([opener, marker]);
        continue;
      }
    }
    if (marker.canOpen) openers.push(marker);
  }

  return pairs;
}

export function buildEmphasis(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const [opener, closer] of pairMarkers(findMarkers(line.text))) {
    const from = line.from + opener.from;
    const to = line.from + closer.to;
    if (overlapsClaimed(ctx, from, to)) continue;

    out.push({ from, to: line.from + opener.to, deco: Decoration.replace({}) });
    out.push({
      from: line.from + closer.from,
      to,
      deco: Decoration.replace({})
    });
    claimSpan(ctx, from, to);

    // `~~` gets a real strikethrough; the syntax highlighter has no tag for it.
    if (opener.text === '~~' && closer.from > opener.to) {
      out.push({
        from: line.from + opener.to,
        to: line.from + closer.from,
        deco: Decoration.mark({ class: 'ty-strike' })
      });
    }
  }

  return out;
}

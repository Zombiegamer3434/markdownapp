import { type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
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
 *
 * Whole delimiter runs are matched as one unit (`***bold***` is three stars on
 * each side, not `**` + `*`), so a run is hidden completely or not at all.
 * Claims are checked per run: pairs nest, so testing the whole pair range
 * would let the inner pair veto the outer one.
 */

interface Marker {
  from: number;
  to: number;
  text: string;
  canOpen: boolean;
  canClose: boolean;
}

// A run is a maximal stretch of one delimiter character. Splitting `***` into
// `**` + `*` would leave a stray star once a pair is hidden.
const DELIMITER_RUN_RE = /(\*+|_+|~+)/g;

const isSpace = (ch: string | undefined): boolean =>
  ch === undefined || /\s/.test(ch);

const isWord = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

function findMarkers(text: string): Marker[] {
  const markers: Marker[] = [];
  for (const m of text.matchAll(DELIMITER_RUN_RE)) {
    const run = m[0];
    // Emphasis runs longer than three delimiters are not meaningful prose;
    // leave them literal rather than guessing which subset was intended.
    if (run.length > 3) continue;
    // `~~` is the only tilde form we render; a lone `~` stays literal text.
    if (run[0] === '~' && run.length !== 2) continue;

    const from = m.index ?? 0;
    const to = from + run.length;
    const prev = text[from - 1];
    const next = text[to];
    const underscore = run[0] === '_';
    markers.push({
      from,
      to,
      text: run,
      // `_` is only a delimiter at a word boundary: it may not open right
      // after a word character, nor close right before one.
      canOpen: !isSpace(next) && (!underscore || !isWord(prev)),
      canClose: !isSpace(prev) && (!underscore || !isWord(next))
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
    const openFrom = line.from + opener.from;
    const openTo = line.from + opener.to;
    const closeFrom = line.from + closer.from;
    const closeTo = line.from + closer.to;

    // Check the two delimiter runs, not the text between them: emphasis may
    // nest inside emphasis, but a run that sits in a link, image or code span
    // must stay literal. Skipping the whole pair keeps markers balanced.
    if (
      overlapsClaimed(ctx, openFrom, openTo) ||
      overlapsClaimed(ctx, closeFrom, closeTo)
    ) {
      continue;
    }

    out.push({ from: openFrom, to: openTo, deco: Decoration.replace({}) });
    out.push({ from: closeFrom, to: closeTo, deco: Decoration.replace({}) });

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

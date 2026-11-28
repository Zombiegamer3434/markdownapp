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
 * Cheap inline plugin syntaxes from the markdown-it demo:
 *   :smile:  → 😄        H~2~O → H₂O       29^th^ → 29ᵗʰ
 *   ++ins++  → underline  ==mark== → highlight
 *
 * Every rule runs after code/links, so these markers stay literal inside code
 * spans, fenced code, and link/image destinations (those spans are claimed).
 */

const EMOJI: Record<string, string> = {
  '+1': '👍',
  blush: '😊',
  cry: '😢',
  fire: '🔥',
  heart: '❤️',
  joy: '😂',
  laughing: '😆',
  rocket: '🚀',
  smile: '😄',
  sob: '😭',
  tada: '🎉',
  thinking: '🤔',
  thumbsup: '👍',
  wink: '😉',
  yum: '😋'
};

const EMOTICON: Record<string, string> = {
  ':-)': '🙂',
  ':)': '🙂',
  ':-(': '🙁',
  ':(': '🙁',
  ';-)': '😉',
  ';)': '😉',
  '8-)': '😎',
  '8)': '😎',
  ':-D': '😄',
  ':D': '😄',
  ':-P': '😛',
  ':P': '😛'
};

const EMOJI_RE = /(?<!:):([a-z0-9_+-]+):/g;
const EMOTICON_RE = /(?<![\w])(:-?\)|:-?\(|;-?\)|8-?\)|:-?D|:-?P)(?![\w])/g;
const SUB_RE = /(?<!~)~([^~\s]+)~(?!~)/g;
const SUP_RE = /(?<!\^)\^([^\^\s]+)\^(?!\^)/g;
const INS_RE = /(?<!\+)\+\+([^+\n]+?)\+\+(?!\+)/g;
const MARK_RE = /(?<!=)==([^=\n]+?)==(?!=)/g;

/** Replace a whole token with a text widget (emoji, emoticon). */
function tokenWidget(
  ctx: LineContext,
  line: Line,
  index: number,
  source: string,
  text: string
): PendingDeco | null {
  const start = line.from + index;
  const end = start + source.length;
  if (isEscaped(ctx, start) || overlapsClaimed(ctx, start, end)) return null;
  claimSpan(ctx, start, end, 'plugin');
  return {
    from: start,
    to: end,
    deco: Decoration.replace({ widget: new TextWidget(text) })
  };
}

/** Hide two delimiters and style the content between them. */
function delimited(
  ctx: LineContext,
  line: Line,
  match: RegExpExecArray,
  content: string,
  className: string
): PendingDeco[] | null {
  const start = line.from + (match.index ?? 0);
  const end = start + match[0].length;
  if (isEscaped(ctx, start) || overlapsClaimed(ctx, start, end)) return null;

  const out: PendingDeco[] = [];
  const openLength = match[0].indexOf(content);
  const closeStart = start + openLength + content.length;
  out.push({ from: start, to: start + openLength, deco: Decoration.replace({}) });
  out.push({ from: closeStart, to: end, deco: Decoration.replace({}) });
  if (content.length > 0) {
    out.push({
      from: start + openLength,
      to: closeStart,
      deco: Decoration.mark({ class: className })
    });
  }
  claimSpan(ctx, start, end, 'plugin');
  return out;
}

export function buildInlinePlugins(
  line: Line,
  ctx: LineContext
): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(EMOJI_RE)) {
    const text = EMOJI[m[1].toLowerCase()];
    if (!text) continue;
    const deco = tokenWidget(ctx, line, m.index ?? 0, m[0], text);
    if (deco) out.push(deco);
  }

  for (const m of line.text.matchAll(EMOTICON_RE)) {
    const text = EMOTICON[m[1]];
    if (!text) continue;
    const deco = tokenWidget(ctx, line, m.index ?? 0, m[0], text);
    if (deco) out.push(deco);
  }

  // Sub/sup content is the capture group; `openLength` is one char.
  for (const m of line.text.matchAll(SUB_RE)) {
    const deco = delimited(ctx, line, m, m[1], 'ty-sub');
    if (deco) out.push(...deco);
  }
  for (const m of line.text.matchAll(SUP_RE)) {
    const deco = delimited(ctx, line, m, m[1], 'ty-sup');
    if (deco) out.push(...deco);
  }
  for (const m of line.text.matchAll(INS_RE)) {
    const deco = delimited(ctx, line, m, m[1], 'ty-ins');
    if (deco) out.push(...deco);
  }
  for (const m of line.text.matchAll(MARK_RE)) {
    const deco = delimited(ctx, line, m, m[1], 'ty-mark');
    if (deco) out.push(...deco);
  }

  return out;
}

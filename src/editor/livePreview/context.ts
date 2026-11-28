import { type EditorState, type Line } from '@codemirror/state';
import { Decoration } from '@codemirror/view';

export type PendingDeco = { from: number; to: number; deco: Decoration };

/** Map a markdown image src (often a relative path) to a URL the webview can load. */
export type ResolveImage = (src: string) => string;

/**
 * The parts of a document line an inline rule reads. A table cell is rendered
 * as a bounded slice inside one line, so rules take this shape instead of a
 * full `Line`: the slice's `from`/`to` are the cell bounds and `text` is the
 * cell source, which keeps every match away from the `|` delimiters and the
 * neighbouring cells.
 */
export type InlineSource = Pick<Line, 'from' | 'to' | 'text'>;

/** First/last flags for a content row inside a fenced code block. */
export interface CodeLineInfo {
  first: boolean;
  last: boolean;
  /** True for a four-space indented code block (not fence content). */
  indented?: boolean;
}

export type ClaimKind =
  | 'syntax'
  | 'escape'
  | 'code'
  | 'link'
  | 'image'
  | 'html'
  | 'plugin';

export interface Claim {
  from: number;
  to: number;
  kind: ClaimKind;
}

export interface LinkReference {
  href: string;
  title?: string;
}

export interface LineContext {
  /** True when the caret (or any line of a multi-line selection) is on this line. */
  active: boolean;
  /** Spans already consumed by an earlier, more specific construct. */
  claimed: Claim[];
  resolveImage: ResolveImage;
  /** Document-level `[id]: url "title"` map, collected once per rebuild. */
  references: Map<string, LinkReference>;
}

/** Which part of a fenced code block a line belongs to. */
export type FenceLine =
  | { kind: 'delimiter' }
  | ({ kind: 'content' } & CodeLineInfo);

export interface FenceLineContext extends LineContext {
  fence: FenceLine;
}

/* ---- Block syntax ---- */

export const HEADING_RE = /^(#{1,6})\s/;
// One or more nested quote markers (`>`, `>>`, `> >`). Nesting depth is not
// rendered as indentation; every marker run collapses into one tinted row.
export const QUOTE_RE = /^(?:[ \t]*>[ \t]?)+/;
export const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
export const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
export const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/* ---- List syntax ---- */

export const TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+|$)/;
export const BULLET_RE = /^([ \t]*)([-*+])([ \t]+)/;
export const ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])([ \t]+)/;

/* ---- Inline syntax ---- */

// Global regexes are only iterated with `String.prototype.matchAll`, which
// clones the pattern and never mutates the shared `lastIndex`.
export const IMAGE_RE = /!\[([^\]]*)\]\(((?:[^()\\]|\\.|\([^()]*\))*)\)/g;
// Destination may contain one balanced pair of parentheses (e.g. Wikipedia
// `Foo_(bar)` URLs) and backslash escapes; deeper nesting is not supported.
export const LINK_RE = /\[([^\]]*)\]\(((?:[^()\\]|\\.|\([^()]*\))*)\)/g;
export const IMAGE_REF_RE = /!\[([^\]]*)\]\[([^\]]*)\]/g;
export const LINK_REF_RE = /\[([^\]]*)\]\[([^\]]*)\]/g;
// CommonMark code spans are delimited by runs of *equal* backtick length, so
// ``code`` and `code` are different spans. The content may contain shorter
// backtick runs (``a ` b``).
export const INLINE_CODE_RE = /(`+)([\s\S]+?)\1/g;
export const EMPHASIS_RE = /(\*\*|__|\*|_|~~)/g;

/** Build a line decoration, optionally with a hanging indent. */
export function lineDeco(
  className: string,
  from: number,
  indent?: number
): PendingDeco {
  const attributes =
    indent === undefined || indent === 0
      ? undefined
      : { style: `--ty-indent: ${indent}` };
  return {
    from,
    to: from,
    deco: Decoration.line({ class: className, attributes })
  };
}

export function activeLineNumbers(state: EditorState): Set<number> {
  const doc = state.doc;
  const active = new Set<number>();
  for (const range of state.selection.ranges) {
    const a = doc.lineAt(range.anchor).number;
    const b = doc.lineAt(range.head).number;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    for (let i = lo; i <= hi; i++) active.add(i);
  }
  return active;
}

/** Cheap identity for "which lines are active", to skip needless rebuilds. */
export function activeLinesKey(state: EditorState): string {
  return [...activeLineNumbers(state)].join(',');
}

/**
 * Destination part of a raw `(...)` source: the text between the parentheses,
 * unwrapped from `<...>` and stripped of a trailing `"title"`, `'title'` or
 * `(title)`.
 *
 * Titles are only removed when whitespace separates them from the destination,
 * so a URL that itself ends in parentheses (`Foo_(bar)`) survives. Escapes are
 * left in place for the consumer to interpret.
 */
export function linkDestination(raw: string): string {
  const trimmed = raw.trim();
  // An angle-bracketed destination may contain spaces and is taken verbatim;
  // any title after the closing `>` is not part of it.
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    return close > 0 ? trimmed.slice(1, close) : trimmed;
  }
  return trimmed
    .replace(
      /[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\([^()]*\))[ \t]*$/,
      ''
    )
    .trim();
}

/** Map a markdown image src (often a relative path) to the bare destination. */
export function findImageSource(raw: string): string {
  return linkDestination(raw);
}

export function overlapsClaimed(
  ctx: LineContext,
  from: number,
  to: number,
  ignore: ClaimKind[] = []
): boolean {
  return ctx.claimed.some(
    (claim) =>
      !ignore.includes(claim.kind) && from < claim.to && to > claim.from
  );
}

export function claimSpan(
  ctx: LineContext,
  from: number,
  to: number,
  kind: ClaimKind = 'syntax'
): void {
  ctx.claimed.push({ from, to, kind });
}

/** True when the character at `pos` is the target of a backslash escape. */
export function isEscaped(ctx: LineContext, pos: number): boolean {
  return ctx.claimed.some(
    (claim) => claim.kind === 'escape' && claim.from <= pos && pos < claim.to
  );
}

/** Normalize a reference id the way CommonMark does (case/space folding). */
export function normalizeReferenceKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Resolve `[text][id]` / `![alt][id]`; the empty id reuses the label. */
export function resolveReference(
  ctx: LineContext,
  label: string,
  id: string
): LinkReference | undefined {
  const key = normalizeReferenceKey(id === '' ? label : id);
  return ctx.references.get(key);
}

/** Start offset of a regex match within a line. */
export function matchStart(
  line: InlineSource,
  match: RegExpExecArray | RegExpMatchArray
): number {
  return line.from + (match.index ?? 0);
}

import {
  type EditorState,
  type Extension,
  type Line,
  type Text
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view';
import {
  FENCE_CLOSE_RE,
  FENCE_OPEN_RE,
  activeLineNumbers,
  activeLinesKey,
  lineDeco,
  type CodeLineInfo,
  type InlineSource,
  type LineContext,
  type PendingDeco,
  type ResolveImage
} from './context';
import { buildHeadings } from './inline/headings';
import { buildEmphasis } from './inline/emphasis';
import { buildLinks } from './inline/links';
import { buildCode } from './inline/code';
import { buildEscapes } from './inline/escapes';
import { buildAutolinks } from './inline/autolinks';
import { buildHtml } from './inline/html';
import { buildEntities } from './inline/entities';
import { buildInlinePlugins } from './inline/plugins';
import { buildTypography } from './inline/typographer';
import { buildHardBreak } from './inline/breaks';
import { collectReferences } from './document';
import { buildLists } from './blocks/lists';
import { buildTasks } from './blocks/tasks';
import { buildFences } from './blocks/fences';
import { buildHr } from './blocks/hr';
import { buildImages } from './blocks/images';
import { buildQuotes } from './blocks/quotes';
import { buildTable, collectTables, tableCellRanges } from './blocks/tables';

export interface LiveRenderOptions {
  /** Map a markdown image src (often a relative path) to a URL the webview can load. */
  resolveImage?: (src: string) => string;
}

/* ---- Fence tracking ---- */

interface OpenFence {
  char: string;
  length: number;
}

interface CodeBlocks {
  /** Fence delimiter lines (opening and closing). */
  fence: Set<number>;
  /** Ranges of content lines inside fences, keyed by line number. */
  content: Map<number, CodeLineInfo>;
}

function parseFenceOpen(text: string): OpenFence | null {
  const m = FENCE_OPEN_RE.exec(text);
  if (!m) return null;
  // Backtick fences may not contain a backtick in their info string.
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return { char: m[2][0], length: m[2].length };
}

/**
 * Walk the document once and record fence delimiters plus the first/last
 * line of each fenced block. Done ahead of the decoration pass so a block's
 * rows can all be styled consistently.
 */
function collectCodeBlocks(doc: Text): CodeBlocks {
  const fence = new Set<number>();
  const content = new Map<number, CodeLineInfo>();
  let open: OpenFence | null = null;
  let inside: number[] = [];

  const flush = (): void => {
    if (inside.length === 0) return;
    for (let i = 0; i < inside.length; i++) {
      content.set(inside[i], {
        first: i === 0,
        last: i === inside.length - 1
      });
    }
    inside = [];
  };

  for (let ln = 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;

    if (!open) {
      const next = parseFenceOpen(text);
      if (next) {
        open = next;
        fence.add(ln);
      }
      continue;
    }

    const close = FENCE_CLOSE_RE.exec(text);
    if (close && close[1][0] === open.char && close[1].length >= open.length) {
      fence.add(ln);
      open = null;
      flush();
    } else {
      inside.push(ln);
    }
  }

  // Unclosed fence: treat the rest of the document as code.
  flush();

  // Four-space indented code blocks. An indented run cannot interrupt a
  // paragraph in CommonMark, so it only starts after a blank line (or at the
  // top of the document).
  let indented: number[] = [];
  const flushIndented = (): void => {
    for (let i = 0; i < indented.length; i++) {
      content.set(indented[i], {
        first: i === 0,
        last: i === indented.length - 1,
        indented: true
      });
    }
    indented = [];
  };

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (fence.has(ln) || content.has(ln)) {
      flushIndented();
      continue;
    }
    const text = doc.line(ln).text;
    if (!/^(?: {4}|\t)/.test(text)) {
      flushIndented();
      continue;
    }
    if (indented.length === 0 && ln > 1 && doc.line(ln - 1).text.trim() !== '') {
      // Para continuation, not code.
      continue;
    }
    indented.push(ln);
  }
  flushIndented();

  return { fence, content };
}

/* ---- Inline rules ---- */

type InlineRule = (line: InlineSource, ctx: LineContext) => PendingDeco[];

/**
 * The inline chain, in precedence order: earlier, more specific constructs
 * claim spans so later inline rules skip them. Backtick spans outrank
 * links/images in CommonMark, so `` `[a](b)` `` must stay code. Escapes come
 * before the rules they suppress (`\*` is literal); images/links before
 * autolinks so a URL inside `[label](url)` is not marked a second time.
 */
const INLINE_RULES: InlineRule[] = [
  buildCode,
  buildEscapes,
  buildImages,
  buildLinks,
  buildAutolinks,
  buildHtml,
  buildEntities,
  buildInlinePlugins,
  buildEmphasis,
  buildTypography
];

/**
 * Run the inline chain over one source span. The chain is shared by normal
 * lines and table cells; a cell passes a bounded slice of its line.
 */
function buildInlineRules(line: InlineSource, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];
  for (const rule of INLINE_RULES) {
    out.push(...rule(line, ctx));
    // A rule may only claim text it was given. Enforcing that here keeps a
    // claim made in one table cell from suppressing a later rule in the next.
    ctx.claimed = ctx.claimed.filter(
      (claim) => claim.from >= line.from && claim.to <= line.to
    );
  }
  return out;
}

/**
 * Render inline markdown inside each cell of a previewed table row.
 *
 * The row chrome (line class, `.ty-cell` width marks, `│` widgets) is already
 * built. Each cell is then handed to the inline chain as a bounded source
 * slice: the slice keeps regex matches from spanning a pipe or crossing into
 * a neighbouring cell, and the range filter drops any decoration a rule
 * returns outside it. Pipes and cell geometry therefore stay untouched.
 */
function buildTableCellInline(line: Line, base: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const [from, to] of tableCellRanges(line.text)) {
    if (to <= from) continue;
    const cellFrom = line.from + from;
    const cellTo = line.from + to;
    const cell: InlineSource = {
      from: cellFrom,
      to: cellTo,
      text: line.text.slice(from, to)
    };
    // Claims are per cell: a code span, link or escape in one cell must not
    // silence the same-looking syntax in a sibling cell.
    const cellCtx: LineContext = { ...base, claimed: [] };

    for (const deco of buildInlineRules(cell, cellCtx)) {
      if (deco.from < cellFrom || deco.to > cellTo) continue;
      out.push(deco);
    }
  }

  return out;
}

/* ---- Decoration building ---- */

/**
 * Build Typora-style live-preview decorations.
 *
 * The caret's line (or every line in a multi-line selection) is always left
 * completely raw. Everything below only applies to unfocused lines:
 * - fenced code blocks collapse their fence rows and share one code surface
 * - bullet/task markers hide and render as gutter glyphs
 * - ordered markers stay, with a hanging gutter
 * - thematic breaks become block widgets
 * - images become inline widgets
 * - headings/emphasis/inline code/link chrome keep their existing treatment
 */
export function buildLiveDecorations(
  state: EditorState,
  resolveImage: ResolveImage
): DecorationSet {
  const doc = state.doc;
  const activeLines = activeLineNumbers(state);
  const { fence, content: codeLines } = collectCodeBlocks(doc);
  // Tables consume the fence/code map above instead of scanning for fences
  // again; a `|` row inside a fenced block is just code.
  const tableRows = collectTables(
    doc,
    (ln) => fence.has(ln) || codeLines.has(ln)
  );
  const { byKey: references, lineKeys: definitionLines } = collectReferences(
    doc,
    (ln) => fence.has(ln) || codeLines.has(ln)
  );
  const pending: PendingDeco[] = [];

  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    const text = line.text;

    // Fenced code: hide both delimiter rows entirely while they are not
    // being edited. The code rows themselves get a shared line class.
    if (fence.has(ln)) {
      pending.push(
        ...buildFences(line, {
          active: activeLines.has(ln),
          claimed: [],
          resolveImage,
          references,
          fence: { kind: 'delimiter' }
        })
      );
      continue;
    }

    const codeInfo = codeLines.get(ln);
    if (codeInfo) {
      pending.push(
        ...buildFences(line, {
          active: activeLines.has(ln),
          claimed: [],
          resolveImage,
          references,
          fence: {
            kind: 'content',
            first: codeInfo.first,
            last: codeInfo.last,
            indented: codeInfo.indented
          }
        })
      );
      // Never run inline/block markdown over code content.
      continue;
    }

    const tableRow = tableRows.get(ln);
    if (tableRow) {
      const active = activeLines.has(ln);
      const tableCtx: LineContext = {
        active,
        claimed: [],
        resolveImage,
        references
      };
      pending.push(...buildTable(line, tableCtx, tableRow));
      // The active row stays raw so its source is editable, and the delimiter
      // row is collapsed chrome. Only previewed header/body cells get inline
      // rendering; `.ty-cell`/`.ty-pipe` above are never re-claimed here.
      if (!active && tableRow.role !== 'delim') {
        pending.push(...buildTableCellInline(line, tableCtx));
      }
      continue;
    }

    // `[id]: url "title"` is a document-level definition, not body text.
    if (definitionLines.has(ln)) {
      if (!activeLines.has(ln) && text.length > 0) {
        pending.push(lineDeco('ty-link-def', line.from));
        pending.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({})
        });
      }
      continue;
    }

    if (!text) continue;

    const ctx: LineContext = {
      active: activeLines.has(ln),
      claimed: [],
      resolveImage,
      references
    };

    // Thematic break: replace the row with an inline rule widget. A `---` row
    // directly under a paragraph is a setext H2 in CommonMark, but we keep the
    // HR reading on purpose (Typora does the same); see `blocks/hr.ts`.
    const hr = buildHr(line, ctx);
    if (hr.length > 0) {
      pending.push(...hr);
      continue;
    }

    // Line-level marks apply even while the caret is on the line.
    pending.push(...buildHeadings(line, ctx));
    pending.push(...buildQuotes(line, ctx));

    // Active line: show raw markdown, nothing hidden beyond the heading size.
    if (ctx.active) continue;

    // Block markers claim their prefix before the inline chain runs; the
    // shared chain (see `INLINE_RULES`) keeps its own precedence.
    pending.push(...buildTasks(line, ctx));
    pending.push(...buildLists(line, ctx));
    pending.push(...buildInlineRules(line, ctx));
    pending.push(...buildHardBreak(line, ctx));
  }

  // Let RangeSet sort by (from, startSide). RangeSetBuilder demands a stricter
  // order than plain (from, to), which breaks once a mark and a replace share
  // a start position.
  return Decoration.set(
    pending.map((p) => p.deco.range(p.from, p.to)),
    true
  );
}

/** Typora-style live preview; all decorations are skipped on active lines. */
export function livePreview(options: LiveRenderOptions = {}): Extension {
  const resolveImage = options.resolveImage ?? ((src: string) => src);

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private activeKey: string;
      constructor(view: EditorView) {
        this.activeKey = activeLinesKey(view.state);
        this.decorations = buildLiveDecorations(view.state, resolveImage);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged) {
          this.activeKey = activeLinesKey(update.state);
          this.decorations = buildLiveDecorations(update.state, resolveImage);
          return;
        }
        // Cursor moves inside the same line(s) produce identical decorations.
        // Rebuilding the whole document on every arrow key is the main source
        // of jank on large files, so only rebuild when the active set changes.
        if (update.selectionSet || update.viewportChanged) {
          const key = activeLinesKey(update.state);
          if (key === this.activeKey) return;
          this.activeKey = key;
          this.decorations = buildLiveDecorations(update.state, resolveImage);
        }
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}

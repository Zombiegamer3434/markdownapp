import {
  type EditorState,
  type Extension,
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
  type CodeLineInfo,
  type LineContext,
  type PendingDeco,
  type ResolveImage
} from './context';
import { buildHeadings } from './inline/headings';
import { buildEmphasis } from './inline/emphasis';
import { buildLinks } from './inline/links';
import { buildCode } from './inline/code';
import { buildLists } from './blocks/lists';
import { buildTasks } from './blocks/tasks';
import { buildFences } from './blocks/fences';
import { buildHr } from './blocks/hr';
import { buildImages } from './blocks/images';
import { buildQuotes } from './blocks/quotes';
import { buildTable, collectTables } from './blocks/tables';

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
  return { fence, content };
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
          fence: {
            kind: 'content',
            first: codeInfo.first,
            last: codeInfo.last
          }
        })
      );
      // Never run inline/block markdown over code content.
      continue;
    }

    const tableRow = tableRows.get(ln);
    if (tableRow) {
      pending.push(
        ...buildTable(
          line,
          { active: activeLines.has(ln), claimed: [], resolveImage },
          tableRow
        )
      );
      // Table rows keep their cell source as-is; only the pipes and row chrome
      // are decorated, so later inline rules must not claim the same spans.
      continue;
    }

    if (!text) continue;

    const ctx: LineContext = {
      active: activeLines.has(ln),
      claimed: [],
      resolveImage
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

    // Rule order matters: earlier, more specific constructs claim spans so
    // later inline rules skip them. Backtick spans outrank links/images in
    // CommonMark, so `` `[a](b)` `` must stay code.
    pending.push(...buildTasks(line, ctx));
    pending.push(...buildLists(line, ctx));
    pending.push(...buildCode(line, ctx));
    pending.push(...buildImages(line, ctx));
    pending.push(...buildLinks(line, ctx));
    pending.push(...buildEmphasis(line, ctx));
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

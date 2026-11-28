import { type Line, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { lineDeco, type LineContext, type PendingDeco } from '../context';

/**
 * GFM tables, Typora-style: only the rows the caret is *not* on are styled.
 *
 * This is a styled-source table, not a full grid editor. Every markdown row
 * remains its own `.cm-line`, so column alignment cannot come from the browser
 * table layout. Instead each cell becomes an inline-block with a computed
 * width: the rows use a monospace font, so one `ch` is exactly one glyph and
 * every column agrees on its width. Each column gets its longest word plus a
 * proportional slice of the row's remaining width, so the text wraps *inside*
 * the cell and a narrow column never squeezes words like `Option` onto two
 * lines. Delimiters turn into a `│` widget (outer pipes are hidden) and the
 * delimiter row collapses into a separator.
 *
 * The visible column separator is not the `│` glyph: a wrapped row would show
 * it on its first visual line only. The glyph is transparent (it still holds
 * the column open) and each row carries one absolutely positioned overlay that
 * paints a full-height 1px rule per pipe, so the line is continuous through
 * every wrapped line and across row borders. Positions depend on the resolved
 * percentage widths, so they are measured after layout, not computed here.
 */

export type TableRole = 'header' | 'delim' | 'body';

export type CellAlign = 'left' | 'center' | 'right';

/** Per-line table metadata, computed once per rebuild. */
export interface TableRowInfo {
  role: TableRole;
  /** First visible row of the table (rounded top corners). */
  first: boolean;
  /** Last visible row of the table (rounded bottom corners). */
  last: boolean;
  /** Widest cell of each column, in characters; shared by every row. */
  widths: number[];
  /** Narrowest safe width per column, in characters (longest word). */
  minWords: number[];
  /** Per-column alignment from the delimiter row (`:--`, `:-:`, `--:`). */
  aligns: CellAlign[];
}

interface RowParts {
  /** Cell ranges within the line; excludes the surrounding pipes. */
  cells: Array<[number, number]>;
  /** Offsets of unescaped `|` characters. */
  pipes: number[];
}

const DELIM_CELL_RE = /^:?-+:?$/;

/** Lines that begin another block construct end a table, per GFM. */
const BLOCK_START_RE =
  /^ {0,3}(?:#{1,6}[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3,}|~{3,})/;

/**
 * Narrowest cell width, in characters, that keeps every word whole.
 *
 * `white-space: pre-wrap` preserves the padding space at the start of a raw
 * cell, and a space at the *start* of a line is not hanging: it competes with
 * the word for the first line box. So the first word's leading spaces count
 * toward the floor. Later words can start a fresh line, where their preceding
 * space hangs off the previous line, so only the word itself matters.
 *
 * Link and image destinations are dropped first: they are hidden when the cell
 * renders (`.ty-link`, `.ty-image`), and a data URI would otherwise become the
 * column's "longest word" and make the whole table unreadable.
 */
function minCellChars(text: string): number {
  let min = 1;
  let first = true;
  for (const match of text.replace(/\]\([^)\s]*\)/g, ']').matchAll(/\S+/g)) {
    const lead = first ? (match.index ?? 0) : 0;
    min = Math.max(min, lead + match[0].length);
    first = false;
  }
  return min;
}

/** Offsets of `|` characters that are not escaped with a backslash. */
function pipePositions(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '|') continue;
    let slashes = 0;
    for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) slashes++;
    if (slashes % 2 === 0) out.push(i);
  }
  return out;
}

/** Split a table row into cell ranges and pipe offsets; null without a pipe. */
function splitRow(text: string): RowParts | null {
  const pipes = pipePositions(text);
  if (pipes.length === 0) return null;

  const cells: Array<[number, number]> = [];
  let start = 0;
  for (const pipe of pipes) {
    cells.push([start, pipe]);
    start = pipe + 1;
  }
  cells.push([start, text.length]);

  // A leading/trailing pipe produces an empty outer segment; indentation
  // before a leading pipe is equally outside the table.
  const blank = ([from, to]: [number, number]): boolean =>
    text.slice(from, to).trim() === '';
  if (cells.length > 1 && blank(cells[0])) cells.shift();
  if (cells.length > 1 && blank(cells[cells.length - 1])) cells.pop();

  return { cells, pipes };
}

/**
 * Line-relative ranges of a row's cells, outer pipes excluded. Inline rules run
 * per cell against exactly these slices so no decoration can cross a `|`.
 */
export function tableCellRanges(text: string): Array<[number, number]> {
  return splitRow(text)?.cells ?? [];
}

/**
 * Find contiguous GFM tables without re-scanning fences: the caller passes
 * the same predicate the index already uses for fenced/code lines.
 */
export function collectTables(
  doc: Text,
  isCodeLine: (lineNumber: number) => boolean
): Map<number, TableRowInfo> {
  const rows = new Map<number, TableRowInfo>();
  let ln = 1;

  while (ln <= doc.lines) {
    if (isCodeLine(ln)) {
      ln++;
      continue;
    }

    const headerText = doc.line(ln).text;
    const header = splitRow(headerText);
    const delim =
      ln < doc.lines && !isCodeLine(ln + 1)
        ? splitRow(doc.line(ln + 1).text)
        : null;
    const validDelim =
      delim !== null &&
      header !== null &&
      header.cells.length === delim.cells.length &&
      delim.cells.every(([from, to]) =>
        DELIM_CELL_RE.test(doc.line(ln + 1).text.slice(from, to).trim())
      );

    if (!header || !delim || !validDelim || BLOCK_START_RE.test(headerText)) {
      ln++;
      continue;
    }

    // Body rows continue until a blank line, a code block, another block
    // construct, or a row with no unescaped pipe.
    let next = ln + 2;
    while (next <= doc.lines && !isCodeLine(next)) {
      const text = doc.line(next).text;
      if (splitRow(text) === null || BLOCK_START_RE.test(text)) break;
      next++;
    }

    const end = next - 1;
    const hasBody = end >= ln + 2;

    // Column widths: the widest *raw* cell (surrounding spaces included)
    // across header and body. Cells are then given a fixed width, so every row
    // produces identical column boxes — this is what makes the columns line up
    // without a real table layout. `minWords` is the narrowest each column may
    // shrink before its longest word would have to break.
    const widths = header.cells.map(([from, to]) => to - from);
    const minWords = header.cells.map(([from, to]) =>
      minCellChars(headerText.slice(from, to))
    );
    for (let i = ln + 2; i <= end; i++) {
      const text = doc.line(i).text;
      const parts = splitRow(text);
      if (!parts) continue;
      parts.cells.forEach(([from, to], col) => {
        if (col >= widths.length) return;
        widths[col] = Math.max(widths[col], to - from);
        minWords[col] = Math.max(minWords[col], minCellChars(text.slice(from, to)));
      });
    }

    const delimText = doc.line(ln + 1).text;
    const aligns: CellAlign[] = delim.cells.map(([from, to]) => {
      const cell = delimText.slice(from, to).trim();
      if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
      if (cell.endsWith(':')) return 'right';
      return 'left';
    });

    rows.set(ln, {
      role: 'header',
      first: true,
      last: !hasBody,
      widths,
      minWords,
      aligns
    });
    rows.set(ln + 1, {
      role: 'delim',
      first: false,
      last: false,
      widths,
      minWords,
      aligns
    });
    for (let i = ln + 2; i <= end; i++) {
      rows.set(i, {
        role: 'body',
        first: false,
        last: i === end,
        widths,
        minWords,
        aligns
      });
    }

    ln = next;
  }

  return rows;
}

class PipeWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'ty-pipe';
    // Kept for its `1ch` layout box only: CSS makes the glyph transparent and
    // the row overlay draws the visible rule.
    span.textContent = '│';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

const pipeWidget = new PipeWidget();

/* ---- Continuous column separators --------------------------------------- */

/** Horizontal cell padding, in px, on each side (see `.ty-cell`). */
const CELL_PAD_X = 7;

/**
 * Border-box width that keeps `chars` characters of the row's monospace font on
 * one line. `ch` is exact here, so this is the hard minimum for a column.
 */
function wordFloor(chars: number): string {
  return `calc(${Math.max(chars, 1)} * 1ch + ${CELL_PAD_X * 2}px)`;
}

/*
 * Where the pipes sit is a function of the *resolved* widths: a cell is a
 * percentage of the reading measure, and its `1ch` word floor is an absolute
 * length, so the browser alone knows the offset. Measuring after layout is the
 * only reliable way to place the rules; a `ch`-based guess would drift by the
 * cell padding as soon as one column shrinks.
 *
 * The overlay is created and destroyed with the decoration, so an active row
 * (raw markdown, no chrome) can never keep a stale rule behind.
 */
const tracked = new Map<HTMLElement, EditorView>();
let resizeObserver: ResizeObserver | null = null;

/** Read one row's pipe offsets, in the overlay's own coordinate space. */
function readRules(overlay: HTMLElement): string[] | null {
  const row = overlay.closest('.cm-line');
  if (!row || !overlay.isConnected) return null;

  const origin = overlay.getBoundingClientRect().left;
  const positions: string[] = [];
  for (const pipe of row.querySelectorAll<HTMLElement>('.ty-pipe')) {
    const rect = pipe.getBoundingClientRect();
    if (rect.width <= 0) continue;
    positions.push(`${Math.round(rect.left + rect.width / 2 - origin)}px 0`);
  }
  return positions;
}

function writeRules(overlay: HTMLElement, positions: string[] | null): void {
  // `null` means "not measured"; an empty array means "measured, no pipes".
  if (positions === null) return;
  const rule = 'linear-gradient(var(--ty-rule-color), var(--ty-rule-color))';
  if (positions.length === 0) {
    // A one-column table has no inner pipe: `background-position` would fall
    // back to `0 0` and paint a stray rule on the row's left border.
    overlay.style.setProperty('--ty-rule-image', 'none');
    return;
  }
  // One image layer per pipe: `background-image` sets the layer count, and
  // extra `background-position` values alone would be ignored.
  overlay.style.setProperty('--ty-rule-image', positions.map(() => rule).join(', '));
  overlay.style.setProperty('--ty-rule-pos', positions.join(', '));
}

function measureRules(view: EditorView, overlay: HTMLElement): void {
  view.requestMeasure<string[] | null>({
    read: () => readRules(overlay),
    write: (positions) => {
      if (!overlay.isConnected) return;
      writeRules(overlay, positions);
    }
  });
}

function trackRules(view: EditorView, overlay: HTMLElement): void {
  tracked.set(overlay, view);

  if (resizeObserver === null && typeof ResizeObserver !== 'undefined') {
    // The offset of a pipe changes with the reading measure and with the font,
    // never with the row's content, so observing the row's box is enough: the
    // overlay fills the row, so it resizes with it.
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const trackedView = tracked.get(el);
        if (!trackedView) continue;
        if (!el.isConnected || !trackedView.dom.isConnected) {
          tracked.delete(el);
          resizeObserver?.unobserve(el);
          continue;
        }
        measureRules(trackedView, el);
      }
    });
  }
  resizeObserver?.observe(overlay);

  measureRules(view, overlay);
}

function untrackRules(overlay: HTMLElement): void {
  tracked.delete(overlay);
  resizeObserver?.unobserve(overlay);
}

/**
 * Row-wide overlay that paints one continuous vertical rule per inner pipe.
 *
 * A `ViewPlugin` cannot be registered from this module, so the widget is the
 * hook: it exists exactly while the row is previewed, and it re-measures on
 * resize (and whenever its signature changes, which recreates the DOM).
 */
class RulesWidget extends WidgetType {
  constructor(private readonly signature: string) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof RulesWidget && other.signature === this.signature;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'ty-table-rules';
    span.setAttribute('aria-hidden', 'true');
    trackRules(view, span);
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }

  destroy(dom: HTMLElement): void {
    untrackRules(dom);
  }
}

/**
 * Style one table row. Active rows stay raw (the caller normally skips them
 * entirely); the delimiter row collapses so it reads as a separator line.
 */
export function buildTable(
  line: Line,
  ctx: LineContext,
  row: TableRowInfo
): PendingDeco[] {
  if (ctx.active) return [];

  let cls =
    row.role === 'header'
      ? 'ty-table-header'
      : row.role === 'body'
        ? 'ty-table-row'
        : 'ty-table-delim';
  if (row.first) cls += ' ty-table-first';
  if (row.last) cls += ' ty-table-last';

  const out: PendingDeco[] = [];

  if (row.role === 'delim') {
    out.push(lineDeco(cls, line.from));
    if (line.text.length > 0) {
      out.push({
        from: line.from,
        to: line.to,
        deco: Decoration.replace({})
      });
    }
    return out;
  }

  const parts = splitRow(line.text);
  if (!parts) return out;

  // Column widths, in characters. Every row of a table shares this plan, which
  // is what lines the columns up without a real table layout.
  //
  // The layout is "floors first, then the rest": each column is guaranteed its
  // longest word (`floor`); spare width is split in proportion to how much
  // wider than that floor the column's widest cell is, and a deficit (a table
  // whose longest words cannot all fit) is split in proportion to the floors,
  // so every column shrinks fairly instead of one collapsing to nothing.
  // The floors and the pipes are subtracted from `100%`, so the widths add up
  // to exactly the reading measure (minus 1px of rounding slack) in both
  // cases: a row can never overflow and therefore never breaks *between* two
  // cells. Words stay whole while the floors fit; past that they break, which
  // is the documented trade-off — overflowing the reading measure is worse.
  const floors = row.minWords.map((w) => Math.max(w, 1));
  const excess = row.widths.map((w, col) => Math.max(w - floors[col], 0));
  const totalExcess = excess.reduce((sum, e) => sum + e, 0);
  const totalFloor = floors.reduce((sum, f) => sum + f, 0);
  const pipeCount = Math.max(floors.length - 1, 0);
  const grow = excess.map((e, col) =>
    totalExcess > 0 ? e / totalExcess : floors[col] / Math.max(totalFloor, 1)
  );
  const shrink = floors.map((f) => f / Math.max(totalFloor, 1));

  // `--ty-free` is what is left of the row after every floor and every pipe;
  // it is a length, split into its surplus (`grow`) and its deficit (`shrink`)
  // so a cell can scale each by its own unitless ratio.
  const rowStyle =
    '--ty-free:calc(100%' +
    floors.map((f) => ` - ${f} * 1ch - ${CELL_PAD_X * 2}px`).join('') +
    ` - ${pipeCount}ch - 1px);` +
    '--ty-grow:max(var(--ty-free), 0px);' +
    '--ty-shrink:min(var(--ty-free), 0px)';

  out.push({
    from: line.from,
    to: line.from,
    deco: Decoration.line({ class: cls, attributes: { style: rowStyle } })
  });

  const lastCol = floors.length - 1;
  parts.cells.forEach(([from, to], col) => {
    if (from >= to) return;
    // GFM drops cells beyond the header's column count; leaving them unmarked
    // keeps their width automatic instead of inventing a column.
    if (col > lastCol) return;
    const align = row.aligns[col] ?? 'left';
    out.push({
      from: line.from + from,
      to: line.from + to,
      deco: Decoration.mark({
        class: 'ty-cell',
        attributes: {
          style:
            `--cell-size:calc(${wordFloor(floors[col])} + ` +
            `${grow[col].toFixed(6)} * var(--ty-grow) + ` +
            `${shrink[col].toFixed(6)} * var(--ty-shrink));` +
            `text-align:${align}`
        }
      })
    });
  });

  // One overlay per row paints the column rules across the row's whole height.
  // Its signature covers everything the rule offsets depend on, so any change
  // to a column's width rebuilds the overlay (and re-measures it).
  out.push({
    from: line.from,
    to: line.from,
    deco: Decoration.widget({
      widget: new RulesWidget(
        `${floors.join(',')}:${grow.map((r) => r.toFixed(4)).join(',')}`
      ),
      side: -1
    })
  });

  // The outer pipes are structural, not content: the row border already
  // frames the table, so rendering them produces a stray `│` at both edges.
  const leading = parts.pipes[0];
  const trailing = parts.pipes[parts.pipes.length - 1];
  const hideLeading = line.text.slice(0, leading).trim() === '';
  const hideTrailing = line.text.slice(trailing + 1).trim() === '';

  for (const pipe of parts.pipes) {
    if ((hideLeading && pipe === leading) || (hideTrailing && pipe === trailing)) {
      out.push({
        from: line.from + pipe,
        to: line.from + pipe + 1,
        deco: Decoration.replace({})
      });
      continue;
    }
    out.push({
      from: line.from + pipe,
      to: line.from + pipe + 1,
      deco: Decoration.replace({ widget: pipeWidget })
    });
  }

  return out;
}

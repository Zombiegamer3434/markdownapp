import { type Line, type Text } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import { lineDeco, type LineContext, type PendingDeco } from '../context';

/**
 * GFM tables, Typora-style: only the rows the caret is *not* on are styled.
 *
 * This is a styled-source table, not a full grid editor. Every markdown row
 * remains its own `.cm-line`, so column alignment cannot come from the browser
 * table layout. Instead each cell becomes an inline-block with a computed
 * `ch` width: the rows use a monospace font, so one `ch` is exactly one glyph
 * and every column agrees on its width. Each cell also carries that column's
 * proportional share of the row; when the natural width exceeds the share the
 * text wraps *inside* the cell. A per-column floor (longest word) keeps a
 * narrow column from squeezing words like `Option` onto two lines. Delimiters
 * turn into a `│` widget (outer pipes are hidden) and the delimiter row
 * collapses into a separator.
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
 */
function minCellChars(text: string): number {
  let min = 1;
  let first = true;
  for (const match of text.matchAll(/\S+/g)) {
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
    span.textContent = '│';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

const pipeWidget = new PipeWidget();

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

  const out: PendingDeco[] = [lineDeco(cls, line.from)];

  if (row.role === 'delim') {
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

  // Cell padding lives on inline spans so the gutter stays consistent even
  // when a cell starts with whitespace. `--cell-w` is the natural column width
  // in `ch`; `--cell-share` is this column's proportional share of the row
  // (fractions, not percent, so CSS can multiply `100%` by it) and
  // `--cell-min-word` is the floor that keeps the longest word whole.
  //
  // The share budget includes room for the `│` widgets and rounding slack:
  // each pipe is about one mono glyph, so reserve 1.5ch per inner pipe plus
  // 2ch overall. The shares therefore sum to under 100% and a row cannot
  // overflow the column (which would otherwise offer the browser a break
  // opportunity between cells). Body rows share the header's allocation.
  const cellWidths = row.widths.map((w) => Math.max(w, 1));
  const totalChars = cellWidths.reduce((sum, w) => sum + w, 0);
  const pipeCount = Math.max(cellWidths.length - 1, 0);
  const rowChars = totalChars + pipeCount * 1.5 + 2;

  parts.cells.forEach(([from, to], col) => {
    if (from >= to) return;
    const width = cellWidths[col] ?? 1;
    const share = width / rowChars;
    const minWord = Math.max(row.minWords[col] ?? 1, 1);
    const align = row.aligns[col] ?? 'left';
    out.push({
      from: line.from + from,
      to: line.from + to,
      deco: Decoration.mark({
        class: 'ty-cell',
        attributes: {
          style:
            `--cell-w:${width};` +
            `--cell-share:${share.toFixed(6)};` +
            `--cell-min-word:${minWord};` +
            `text-align:${align}`
        }
      })
    });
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

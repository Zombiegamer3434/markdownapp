import { type Line, type Text } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import { lineDeco, type LineContext, type PendingDeco } from '../context';

/**
 * GFM tables, Typora-style: only the rows the caret is *not* on are styled.
 *
 * This is a styled-source table, not a full grid editor. Every markdown row
 * remains its own `.cm-line`, so columns line up only as well as the source
 * text does (we use a mono font + tabular numerals to help). Delimiters turn
 * into a `│` widget and the delimiter row collapses into a separator.
 */

export type TableRole = 'header' | 'delim' | 'body';

/** Per-line table metadata, computed once per rebuild. */
export interface TableRowInfo {
  role: TableRole;
  /** First visible row of the table (rounded top corners). */
  first: boolean;
  /** Last visible row of the table (rounded bottom corners). */
  last: boolean;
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
    rows.set(ln, { role: 'header', first: true, last: !hasBody });
    rows.set(ln + 1, { role: 'delim', first: false, last: false });
    for (let i = ln + 2; i <= end; i++) {
      rows.set(i, { role: 'body', first: false, last: i === end });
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
  // when a cell starts with whitespace.
  for (const [from, to] of parts.cells) {
    if (from >= to) continue;
    out.push({
      from: line.from + from,
      to: line.from + to,
      deco: Decoration.mark({ class: 'ty-cell' })
    });
  }

  for (const pipe of parts.pipes) {
    out.push({
      from: line.from + pipe,
      to: line.from + pipe + 1,
      deco: Decoration.replace({ widget: pipeWidget })
    });
  }

  return out;
}

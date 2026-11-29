// Headless regression check for GFM table styling + task checkbox toggles.
// Run: npm run dev  (in another shell)  then: node scripts/verify-tables.mjs
import { inflateSync } from 'node:zlib';

import {
  finish,
  focusEnd,
  loadDoc,
  MOD,
  renderedDoc,
  scrollToLine,
  scrollToLineNumber,
  start,
  waitForRenderedCount
} from './lib/harness.mjs';

/** Perceptual lightness of an `[r, g, b]` pixel. */
const luma = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];

/**
 * Minimal PNG reader for `page.screenshot()` output (8-bit truecolour, with or
 * without alpha, non-interlaced). Used by the separator test to prove the rule
 * is actually painted on every scanline of a wrapped row — a computed style can
 * show the intent, only pixels show the result.
 */
function decodePng(buffer) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('interlaced PNG not supported');
    } else if (type === 'IDAT') {
      idat.push(data);
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) value += paeth(a, b, c);
      row[x] = value & 255;
    }
    prev = row;
  }

  return {
    width,
    height,
    pixel(x, y) {
      const i = y * stride + x * channels;
      return [out[i], out[i + Math.min(1, channels - 1)], out[i + Math.min(2, channels - 1)]];
    }
  };
}

const { browser, page, errors, failures, check } = await start();
// Explicitly resized sections keep their width intent but not a hard-coded
// height: a 700px verification run must stay 700px tall throughout.
const viewportHeight = page.viewportSize()?.height ?? 900;
await page.click('.cm-content');
await page.waitForTimeout(100);

/**
 * Every rendered table row (source line number + classes), read from a
 * scroll-through of the document so tall fixtures are fully covered.
 */
async function tableRows() {
  const doc = await renderedDoc(page);
  return doc.filter((row) =>
    /(^|\s)ty-table-(header|row)(\s|$)/.test(row.cls)
  );
}

/** Source line numbers of every rendered table row. */
async function tableRowLines() {
  return (await tableRows()).map((row) => row.line);
}

const docLines = [
  '| Name | Value |',
  '| --- | :--: |',
  '| alpha | 1 |',
  '| beta | 22 |',
  '',
  '```md',
  '| fake | table |',
  '| --- | --- |',
  '```',
  '',
  '- [ ] first',
  '- [x] second'
];

// Load through the tab test API. Typing would let markdown's
// insertNewlineContinueMarkup rewrite `- ` items mid-fixture.
await loadDoc(page, 'tables.md', docLines.join('\n'));

// Park the caret on the final task row so the table is preview state, then
// read classes from a scroll-through instead of assuming the fixture fits.
await focusEnd(page);
const fullTableDoc = await renderedDoc(page);
const tableDoc = fullTableDoc.filter((row) =>
  /(^|\s)ty-table-(header|row)(\s|$)/.test(row.cls)
);
const tableRowIndexes = tableDoc.map((row) => row.line);
const countCls = (needle) =>
  fullTableDoc.filter((row) => row.cls.includes(needle)).length;
const markCount = (needle) =>
  tableDoc.reduce(
    (total, row) =>
      total +
      row.marks.filter((mark) =>
        new RegExp(`(^|\\s)${needle}(\\s|$)`).test(mark.cls)
      ).length,
    0
  );

const delimLine = fullTableDoc.find((row) =>
  row.cls.includes('ty-table-delim')
)?.line;
await scrollToLine(page, '| alpha | 1 |');
await waitForRenderedCount(page, 3);
const delimHeight = await page.evaluate((n) => {
  const content = document.querySelector('.cm-content');
  const view =
    content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
  const target = view.state.doc.line(n);
  const delim = [...document.querySelectorAll('.cm-line.ty-table-delim')].find(
    (el) => {
      let pos;
      try {
        pos = view.posAtDOM(el, 0);
      } catch {
        return false;
      }
      return pos >= target.from && pos <= target.to;
    }
  );
  return delim ? delim.getBoundingClientRect().height : -1;
}, delimLine);

const tableState = {
  header: countCls('ty-table-header'),
  delim: countCls('ty-table-delim'),
  rows: countCls('ty-table-row'),
  first: countCls('ty-table-first'),
  last: countCls('ty-table-last'),
  pipes: markCount('ty-pipe'),
  cells: markCount('ty-cell'),
  delimHeight
};

check('one table header', tableState.header, 1);
check('one hidden delimiter row', tableState.delim, 1);
check('two body rows (fenced table ignored)', tableState.rows, 2);
check('one top-rounded row', tableState.first, 1);
check('one bottom-rounded row', tableState.last, 1);
if (tableState.pipes < 1) failures.push(`expected .ty-pipe widgets, got ${tableState.pipes}`);
if (tableState.cells < 1) failures.push(`expected .ty-cell marks, got ${tableState.cells}`);
check('delimiter row collapses to zero height', Math.round(tableState.delimHeight), 0);

// Columns must line up even though the source cells have different widths —
// the fixed per-column `ch` width is what guarantees this. Each row is measured
// while scrolled into view; x positions do not move with vertical scrolling.
async function measureAlignment(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    out.push(
      await page.evaluate((lineNumber) => {
        const content = document.querySelector('.cm-content');
        const view =
          content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
        const target = view.state.doc.line(lineNumber);
        const row = [
          ...document.querySelectorAll(
            '.cm-line.ty-table-header, .cm-line.ty-table-row'
          )
        ].find((el) => {
          let pos;
          try {
            pos = view.posAtDOM(el, 0);
          } catch {
            return false;
          }
          return pos >= target.from && pos <= target.to;
        });
        if (!row) return null;
        return {
          cells: [...row.querySelectorAll('.ty-cell')].map((c) =>
            Math.round(c.getBoundingClientRect().x)
          ),
          pipes: row.querySelectorAll('.ty-pipe').length
        };
      }, n)
    );
  }
  return out.filter(Boolean);
}

const alignment = await measureAlignment(tableRowIndexes);
const columnCount = alignment[0]?.cells.length ?? 0;
const alignedColumns = Array.from(
  { length: columnCount },
  (_, i) => new Set(alignment.map((r) => r.cells[i])).size === 1
);
check(
  'column x positions align across rows',
  alignedColumns.every(Boolean),
  true
);
check(
  'only inner pipes render (no stray edge pipes)',
  alignment.every((r) => r.pipes === columnCount - 1),
  true
);

// Row layout: cells must share the top of one visual line. A wrapped cell may
// make the row taller than one line, but the row itself must never split and
// push a later cell onto a second line.
async function rowGeometry(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    const row = await page.evaluate((lineNumber) => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      const target = view.state.doc.line(lineNumber);
      const el = [
        ...document.querySelectorAll(
          '.cm-line.ty-table-header, .cm-line.ty-table-row'
        )
      ].find((node) => {
        let pos;
        try {
          pos = view.posAtDOM(node, 0);
        } catch {
          return false;
        }
        return pos >= target.from && pos <= target.to;
      });
      if (!el) return null;
      const style = getComputedStyle(el);
      const cells = [...el.querySelectorAll('.ty-cell')];
      return {
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(style.lineHeight),
        cellCount: cells.length,
        tops: cells.map((cell) => cell.getBoundingClientRect().top)
      };
    }, n);
    if (row) out.push(row);
  }
  return out;
}

function checkRowGeometry(label, geometry) {
  check(
    `${label}: every preview row keeps both cells`,
    geometry.every((row) => row.cellCount === 2),
    true
  );
  check(
    `${label}: cells share one visual line top`,
    geometry.every(
      (row) => Math.max(...row.tops) - Math.min(...row.tops) <= 1
    ),
    true
  );
  check(
    `${label}: rows are at least one line tall`,
    geometry.every((row) => row.height >= row.lineHeight - 1),
    true
  );
}

const normalGeometry = await rowGeometry(tableRowIndexes);
check('fixture header + body rows measured', normalGeometry.length, 3);
checkRowGeometry('normal width', normalGeometry);

// `:--:` in the delimiter row must reach the rendered cells.
await scrollToLine(page, '| Name | Value |');
const aligns = await page.evaluate(() => {
  const row = document.querySelector('.cm-line.ty-table-header');
  if (!row) return [];
  return [...row.querySelectorAll('.ty-cell')].map(
    (cell) => getComputedStyle(cell).textAlign
  );
});
check('alignment marker centers its column', aligns[1], 'center');

// The first task is an inactive preview row: its `- [ ]` marker is hidden
// and the checkbox is the CSS glyph in the gutter. Hit-test that gutter.
await scrollToLine(page, 'first');
const previewTask = await page.evaluate(() => {
  const line = document.querySelector('.cm-line.ty-task');
  if (!line) return null;
  const rect = line.getBoundingClientRect();
  return {
    text: line.textContent ?? '',
    left: rect.left,
    top: rect.top,
    height: rect.height,
    width: rect.width
  };
});
check('preview task hides raw marker', previewTask?.text, 'first');
if (!previewTask) {
  failures.push('no preview .ty-task row found');
} else {
  // Hit test: x = line's left edge + 8px, which is inside the first 2.2em
  // (2.2 * 16 ≈ 35px) gutter and on the rendered checkbox glyph.
  const gutterX = previewTask.left + 8;
  const midY = previewTask.top + previewTask.height / 2;
  await page.mouse.click(gutterX, midY);
  await page.waitForTimeout(150);

  const done = await page.evaluate(
    () => document.querySelectorAll('.cm-line.ty-task-done').length
  );
  check('gutter click marks the preview task done', done, 1);

  // The gutter click must not have moved the caret, so ArrowUp activates the
  // first task and reveals its raw document text.
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);

  async function activeLine() {
    return page.evaluate(() => {
      const line = document.querySelector('.cm-line.cm-activeLine');
      if (!line) return null;
      const rect = line.getBoundingClientRect();
      return {
        text: line.textContent ?? '',
        left: rect.left,
        top: rect.top,
        height: rect.height,
        width: rect.width
      };
    });
  }

  let line = await activeLine();
  check('gutter click flips [ ] to [x]', line?.text, '- [x] first');
  if (!line) {
    failures.push('no active line found after gutter click');
  } else {
    // Same extension's keymap: Mod-Enter toggles the current task back.
    await page.keyboard.press(`${MOD}+Enter`);
    await page.waitForTimeout(120);
    line = await activeLine();
    check('Mod-Enter flips [x] to [ ]', line?.text, '- [ ] first');

    // A click in the text (well past 2.2em) must place the caret, not toggle.
    await page.mouse.click(line.left + line.width * 0.6, midY);
    await page.waitForTimeout(120);
    line = await activeLine();
    check('text click does not toggle', line?.text, '- [ ] first');
  }
}

/* ---- Cell width / wrapping ----------------------------------------------
 * Cells are inline blocks whose natural width is the widest raw cell in their
 * column. Each cell is capped to that column's percentage share of the row
 * (minus the pipe budget), so the row always fits the text column. The text
 * then wraps inside the cell with `white-space: pre-wrap` +
 * `overflow-wrap: anywhere`; nothing is clipped or ellipsized.
 *
 * These checks pin that: every cell's content fits (scrollWidth <=
 * clientWidth + 1), both cells of a row share one visual line top, and the
 * table never forces a horizontal scrollbar.
 */
async function measureCells(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    out.push(
      ...(await page.evaluate((lineNumber) => {
        const content = document.querySelector('.cm-content');
        const view =
          content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
        const target = view.state.doc.line(lineNumber);
        const row = [
          ...document.querySelectorAll(
            '.cm-line.ty-table-header, .cm-line.ty-table-row'
          )
        ].find((el) => {
          let pos;
          try {
            pos = view.posAtDOM(el, 0);
          } catch {
            return false;
          }
          return pos >= target.from && pos <= target.to;
        });
        if (!row) return [];
        return [...row.querySelectorAll('.ty-cell')].map((cell) => ({
          text: cell.textContent ?? '',
          scrollWidth: cell.scrollWidth,
          clientWidth: cell.clientWidth
        }));
      }, n))
    );
  }
  return out;
}

async function wrapFit() {
  return page.evaluate(() => {
    const wrap = document.querySelector('.editor-wrap');
    return { scrollWidth: wrap.scrollWidth, clientWidth: wrap.clientWidth };
  });
}

const wideContent = [
  '| File | Responsibility |',
  '| --- | --- |',
  '| src/editor/livePreview/index.ts | decoration pass |',
  '| src/editor/livePreview/blocks/tables.ts | GFM tables |',
  '| src/editor/livePreview/inline/emphasis.ts | emphasis pairing |'
].join('\n');

await loadDoc(page, 'wide-table.md', wideContent);
await focusEnd(page);
const wideRowIndexes = await tableRowLines();
const wideCells = await measureCells(wideRowIndexes);
check('wide table renders six cells', wideCells.length, 6);
const clipped = wideCells.filter((c) => c.scrollWidth > c.clientWidth + 1);
if (clipped.length > 0) {
  failures.push(`cells are clipped at normal width: ${JSON.stringify(clipped)}`);
} else {
  console.log('ok - no table cell is clipped or ellipsized at normal width');
}
const wideGeometry = await rowGeometry(wideRowIndexes);
checkRowGeometry('wide table normal width', wideGeometry);
const normalFit = await wrapFit();
check(
  'wide table at normal width: table fits the text column (no horizontal scroll)',
  normalFit.scrollWidth <= normalFit.clientWidth + 1,
  true
);

// Narrow viewport: the long cells must wrap inside their capped boxes. The row
// may get taller, but it must not split into two visual lines and the table
// must still fit the text column without horizontal scrolling.
await page.setViewportSize({ width: 360, height: viewportHeight });
await page.waitForTimeout(400);
const narrowCells = await measureCells(wideRowIndexes);
const narrowClipped = narrowCells.filter((c) => c.scrollWidth > c.clientWidth + 1);
check('narrow viewport still measures every cell', narrowCells.length, 6);
if (narrowClipped.length > 0) {
  failures.push(`cells are clipped at narrow width: ${JSON.stringify(narrowClipped)}`);
} else {
  console.log('ok - no table cell is clipped or ellipsized at narrow width');
}
const narrowGeometry = await rowGeometry(wideRowIndexes);
checkRowGeometry('narrow width', narrowGeometry);
check(
  'narrow width: long cells wrap and rows grow taller',
  narrowGeometry.some((row) => row.height > row.lineHeight + 1),
  true
);
const narrowFit = await wrapFit();
check(
  'narrow width: table fits the text column (no horizontal scroll)',
  narrowFit.scrollWidth <= narrowFit.clientWidth + 1,
  true
);
console.log(
  `note - wide table at 360px: wrap scrollWidth ${narrowFit.scrollWidth}, ` +
    `clientWidth ${narrowFit.clientWidth}; row heights ` +
    `${narrowGeometry.map((r) => Math.round(r.height)).join(', ')}px ` +
    `(one line ${Math.round(narrowGeometry[0].lineHeight)}px)`
);

/* ---- User fixture: wide description column ------------------------------
 * The reported bug: at a 1100px window (720px column) every row put `Option`
 * on one visual line and the whole `Description` cell on the next. Rows are
 * fixed-width grids of inline-block cells, and CodeMirror's lineWrapping
 * (`white-space: break-spaces` + `overflow-wrap: anywhere`) broke between the
 * inline blocks. The fix caps every cell's width to its share of the row and
 * wraps the text *inside* the cell, so the row stays one visual line (it may
 * grow taller) and the table always fits the text column.
 *
 * These checks pin that strategy:
 *   - both cells in a row share a top (within 1px);
 *   - rows are at least one line tall, and wide cells really wrap (so the
 *     height is allowed to exceed one line);
 *   - no cell is clipped/ellipsized (scrollWidth <= clientWidth + 1);
 *   - columns still align, alignment survives, and the table never makes the
 *     reading column scroll horizontally.
 */
const userFixture = [
  '## Tables',
  '',
  '| Option | Description |',
  '| ------ | ----------- |',
  '| data   | path to data files to supply the data that will be passed into templates. |',
  '| engine | engine to be used for processing templates. Handlebars is the default. |',
  '| ext    | extension to be used for dest files. |',
  '',
  'Right aligned columns',
  '',
  '| Option | Description |',
  '| ------:| -----------:|',
  '| data   | path to data files to supply the data that will be passed into templates. |',
  '| engine | engine to be used for processing templates. Handlebars is the default. |',
  '| ext    | extension to be used for dest files. |'
].join('\n');

await page.setViewportSize({ width: 1100, height: viewportHeight });
await loadDoc(page, 'user-wide-table.md', userFixture);
// The fixture ends on a table row; park the caret on the heading instead so
// every header and body row is in preview state.
await page.click('.cm-content');
await page.keyboard.press(`${MOD}+Home`);
await page.waitForFunction(
  () => document.querySelector('.cm-line.cm-activeLine')?.textContent === '## Tables',
  null,
  { timeout: 3000 }
);
const userRowIndexes = await tableRowLines();

async function measureTableRows(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    const row = await page.evaluate((lineNumber) => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      const target = view.state.doc.line(lineNumber);
      const el = [
        ...document.querySelectorAll(
          '.cm-line.ty-table-header, .cm-line.ty-table-row'
        )
      ].find((node) => {
        let pos;
        try {
          pos = view.posAtDOM(node, 0);
        } catch {
          return false;
        }
        return pos >= target.from && pos <= target.to;
      });
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      return {
        height: rect.height,
        right: rect.right,
        lineHeight,
        whiteSpace: getComputedStyle(el).whiteSpace,
        cells: [...el.querySelectorAll('.ty-cell')].map((cell) => {
          const r = cell.getBoundingClientRect();
          return {
            x: Math.round(r.x),
            top: r.top,
            right: r.right,
            width: r.width,
            scrollWidth: cell.scrollWidth,
            clientWidth: cell.clientWidth,
            align: getComputedStyle(cell).textAlign
          };
        })
      };
    }, n);
    if (row) out.push(row);
  }
  return out;
}

const userRows = await measureTableRows(userRowIndexes);
check('user fixture renders two headers + six body rows', userRows.length, 8);

const splitRows = userRows.filter(
  (row) => row.cells.length !== 2 || Math.abs(row.cells[0].top - row.cells[1].top) > 1
);
check(
  'user fixture: cells of a row share one visual line (same top within 1px)',
  splitRows.length,
  0
);

const shortRows = userRows.filter((row) => row.height < row.lineHeight - 1);
check('user fixture: rows are at least one line tall', shortRows.length, 0);

const wrappedRows = userRows.filter((row) => row.height > row.lineHeight + 1);
check(
  'user fixture: long description cells wrap inside the cell',
  wrappedRows.length > 0,
  true
);

const userClipped = userRows.flatMap((row) =>
  row.cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1)
);
check('user fixture: no cell is clipped or ellipsized', userClipped.length, 0);

// Both tables must keep their per-column x positions identical across rows.
const userColumnXs = userRows.map((row) => row.cells.map((cell) => cell.x));
const userColumnsAligned = [0, 1].every(
  (i) => new Set(userColumnXs.map((row) => row[i])).size === 1
);
check('user fixture: columns align across every row', userColumnsAligned, true);

// First table is left-aligned (`------`), second is right-aligned (`------:`).
const userAligns = userRows.map((row) => row.cells.map((cell) => cell.align));
check(
  'user fixture: left table keeps left alignment',
  userAligns.slice(0, 4).every((row) => row.every((a) => a === 'left')),
  true
);
check(
  'user fixture: right-aligned table keeps right alignment',
  userAligns.slice(4).every((row) => row.every((a) => a === 'right')),
  true
);

// 1100px window, 720px reading column: the long Description column exceeds the
// column's natural width, so it wraps and the table fits instead of overflowing.
const wideUserFit = await wrapFit();
check(
  'user fixture at 1100px: table fits the text column (no horizontal scroll)',
  wideUserFit.scrollWidth <= wideUserFit.clientWidth + 1,
  true
);
console.log(
  `note - user fixture at 1100px: wrap scrollWidth ${wideUserFit.scrollWidth}, ` +
    `clientWidth ${wideUserFit.clientWidth}; description cells ` +
    `${userRows[1].cells.map((c) => Math.round(c.width)).join(' / ')}px; ` +
    `row heights ${userRows.map((r) => Math.round(r.height)).join(', ')}px`
);

// Narrower than the reading column: the same wrap strategy must still fit,
// without a horizontal scrollbar and without a row splitting.
await page.setViewportSize({ width: 800, height: viewportHeight });
await page.waitForTimeout(400);
const narrowUserRows = await measureTableRows(userRowIndexes);
const narrowUserFit = await wrapFit();
const narrowSplit = narrowUserRows.filter(
  (row) => row.cells.length !== 2 || Math.abs(row.cells[0].top - row.cells[1].top) > 1
);
const narrowUserClipped = narrowUserRows.flatMap((row) =>
  row.cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1)
);
check('user fixture at 800px: rows still render both cells', narrowUserRows.length, 8);
check('user fixture at 800px: rows never split between cells', narrowSplit.length, 0);
check('user fixture at 800px: no cell is clipped', narrowUserClipped.length, 0);
check(
  'user fixture at 800px: table fits the text column (no horizontal scroll)',
  narrowUserFit.scrollWidth <= narrowUserFit.clientWidth + 1,
  true
);
check(
  'user fixture at 800px: rows are at least one line tall',
  narrowUserRows.every((row) => row.height >= row.lineHeight - 1),
  true
);
console.log(
  `note - user fixture at 800px: wrap scrollWidth ${narrowUserFit.scrollWidth}, ` +
    `clientWidth ${narrowUserFit.clientWidth}; column widths ` +
    `${narrowUserRows[1].cells.map((c) => Math.round(c.width)).join(' / ')}px; ` +
    `row heights ${narrowUserRows.map((r) => Math.round(r.height)).join(', ')}px`
);

/* ---- Inline markdown inside table cells --------------------------------
 * Reported bug: `| **bold** |` kept its `**` markers, because table rows
 * skipped every inline rule. The table chrome is still built once per row;
 * each previewed cell is then handed to the shared inline chain as a bounded
 * slice of the line, so matches can never cross a `|` or a cell boundary.
 *
 * This fixture pins the rendered result: markers hidden, entity/emoji/plugins
 * decoded, link label marked and its URL hidden, inline code tinted, images
 * intact, pipe widgets untouched, and the fixed cell geometry unchanged.
 */
const GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const inlineFixture = [
  '| Style | Link | Code |',
  '| --- | --- | --- |',
  '| **bold** and *italic* | [label](https://example.com) | `x = 1` |',
  `| ~~gone~~ and :smile: | ![alt](${GIF}) | H~2~O and 29^th^ |`,
  '| A &amp; B | ==mark== and ++ins++ | 2 \\* 3 |',
  '',
  'Tail line so the whole table is in preview state.'
].join('\n');

await page.setViewportSize({ width: 1100, height: viewportHeight });
await loadDoc(page, 'inline-cells.md', inlineFixture);
await focusEnd(page);
const inlineRowIndexes = await tableRowLines();

async function measureInlineRows(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    const row = await page.evaluate((lineNumber) => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      const target = view.state.doc.line(lineNumber);
      const el = [
        ...document.querySelectorAll(
          '.cm-line.ty-table-header, .cm-line.ty-table-row'
        )
      ].find((node) => {
        let pos;
        try {
          pos = view.posAtDOM(node, 0);
        } catch {
          return false;
        }
        return pos >= target.from && pos <= target.to;
      });
      if (!el) return null;
      return {
        line: lineNumber,
        text: el.textContent ?? '',
        pipes: el.querySelectorAll('.ty-pipe').length,
        cells: [...el.querySelectorAll('.ty-cell')].map((cell) => {
          const rect = cell.getBoundingClientRect();
          const code = cell.querySelector('.ty-code');
          const strong = [...cell.querySelectorAll('*')].some(
            (node) =>
              Number(getComputedStyle(node).fontWeight) >= 600 &&
              (node.textContent ?? '').includes('bold')
          );
          return {
            text: cell.textContent ?? '',
            x: Math.round(rect.x),
            width: Math.round(rect.width),
            top: rect.top,
            align: getComputedStyle(cell).textAlign,
            scrollWidth: cell.scrollWidth,
            clientWidth: cell.clientWidth,
            link: cell.querySelector('.ty-link')?.textContent ?? null,
            codeFont: code ? getComputedStyle(code).fontFamily : null,
            strong,
            strike: !!cell.querySelector('.ty-strike'),
            sub: (cell.querySelector('.ty-sub')?.textContent ?? null),
            sup: (cell.querySelector('.ty-sup')?.textContent ?? null),
            mark: (cell.querySelector('.ty-mark')?.textContent ?? null),
            ins: (cell.querySelector('.ty-ins')?.textContent ?? null),
            image: !!cell.querySelector('.ty-image img'),
            emoji: cell.textContent?.includes('😄') ?? false
          };
        })
      };
    }, n);
    if (row) out.push(row);
  }
  return out;
}

const inlineTable = await measureInlineRows(inlineRowIndexes);

check('inline fixture renders one header + three body rows', inlineTable.length, 4);
const inlineCells = inlineTable.flatMap((row) => row.cells);
check(
  'inline fixture: every row keeps its inner pipe widgets',
  inlineTable.every((row) => row.pipes === 2),
  true
);
check(
  'inline fixture: no raw pipe inside a rendered cell',
  inlineCells.every((cell) => !cell.text.includes('|')),
  true
);

// Rows 0-2 are the reported constructs; row 3 deliberately escapes a star,
// so the marker sweep stops at row 2.
const markerRows = inlineTable.slice(0, 3);
const markerText = markerRows.flatMap((row) => row.cells.map((c) => c.text));
const leaked = markerText.filter((text) =>
  /\*\*|~~|`|\[|\]\(|:smile:|\*italic\*/.test(text)
);
check(
  'inline fixture: emphasis/strike/code/link/emoji markers are hidden',
  leaked.length,
  0
);
check(
  'inline fixture: no link URL leaks into a cell',
  markerText.some((text) => text.includes('https://')),
  false
);
// A single `*` must only survive where the source escaped it (row 3).
check(
  'inline fixture: no stray star in the rendered rows',
  markerText.filter((text) => text.includes('*')).length,
  0
);

const boldCell = inlineCells.find((cell) => cell.text.includes('bold'));
check('inline fixture: bold cell keeps only its text', boldCell?.text.trim(), 'bold and italic');
check('inline fixture: bold text is rendered bold', boldCell?.strong, true);
await scrollToLine(page, '**bold** and *italic*');
check(
  'inline fixture: italic text keeps its emphasis style',
  await page.evaluate(() => {
    const cell = [...document.querySelectorAll('.ty-cell')].find((c) =>
      (c.textContent ?? '').includes('italic')
    );
    if (!cell) return null;
    return [...cell.querySelectorAll('*')].some(
      (el) =>
        getComputedStyle(el).fontStyle === 'italic' &&
        (el.textContent ?? '').includes('italic')
    );
  }),
  true
);

const linkCell = inlineCells.find((cell) => cell.text.trim() === 'label');
check('inline fixture: link cell renders only its label', linkCell?.text.trim(), 'label');
check('inline fixture: link label is a .ty-link', linkCell?.link, 'label');

const codeCell = inlineCells.find((cell) => cell.text.includes('x = 1'));
check('inline fixture: inline code hides its backticks', codeCell?.text.trim(), 'x = 1');
check(
  'inline fixture: inline code keeps a monospace .ty-code span',
  /mono/i.test(codeCell?.codeFont ?? ''),
  true
);

const strikeCell = inlineCells.find((cell) => cell.text.includes('gone'));
check('inline fixture: strikethrough hides ~~ and styles the text', strikeCell?.strike, true);
check('inline fixture: emoji shortcode renders as an emoji', strikeCell?.emoji, true);

const imageCell = inlineCells.find((cell) => cell.text.trim() === '');
check('inline fixture: image cell renders the image widget', imageCell?.image, true);

const subCell = inlineCells.find((cell) => cell.sub !== null);
check('inline fixture: subscript renders inside a cell', subCell?.sub, '2');
check('inline fixture: superscript renders inside a cell', subCell?.sup, 'th');

check(
  'inline fixture: entity decodes inside a cell',
  inlineCells.some((cell) => cell.text.includes('A & B')),
  true
);
check(
  'inline fixture: ==mark== renders inside a cell',
  inlineCells.some((cell) => cell.mark === 'mark'),
  true
);
check(
  'inline fixture: ++ins++ renders inside a cell',
  inlineCells.some((cell) => cell.ins === 'ins'),
  true
);
check(
  'inline fixture: backslash escape survives as literal text',
  inlineCells.some((cell) => cell.text.trim() === '2 * 3'),
  true
);

// Geometry: the widest raw cell still sets the column, every row agrees on the
// column x/width, both cells of a row share one top, and nothing is clipped.
const inlineColumnXs = inlineTable.map((row) => row.cells.map((cell) => cell.x));
const inlineColumnWidths = inlineTable.map((row) =>
  row.cells.map((cell) => cell.width)
);
check(
  'inline fixture: column x positions align across rows',
  [0, 1, 2].every(
    (i) => new Set(inlineColumnXs.map((row) => row[i])).size === 1
  ),
  true
);
check(
  'inline fixture: column widths stay identical across rows',
  [0, 1, 2].every(
    (i) => new Set(inlineColumnWidths.map((row) => row[i])).size === 1
  ),
  true
);
check(
  'inline fixture: rows keep both cells on one visual line top',
  inlineTable.every(
    (row) =>
      Math.max(...row.cells.map((c) => c.top)) -
        Math.min(...row.cells.map((c) => c.top)) <=
      1
  ),
  true
);
const inlineClipped = inlineCells.filter(
  (cell) => cell.scrollWidth > cell.clientWidth + 1
);
check('inline fixture: no cell is clipped or ellipsized', inlineClipped.length, 0);
check(
  'inline fixture: alignment is unchanged',
  inlineCells.every((cell) => cell.align === 'left'),
  true
);
const inlineFit = await wrapFit();
check(
  'inline fixture: table fits the text column (no horizontal scroll)',
  inlineFit.scrollWidth <= inlineFit.clientWidth + 1,
  true
);

// The active row must stay raw: clicking a cell drops the preview decoration
// for that line so the markdown source is editable again.
await scrollToLine(page, '**bold** and *italic*');
const firstBodyCell = await page.evaluate(() => {
  const cell = document.querySelector('.cm-line.ty-table-row .ty-cell');
  if (!cell) return null;
  const rect = cell.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
});
if (!firstBodyCell) {
  failures.push('inline fixture: no body cell to activate');
} else {
  await page.mouse.click(firstBodyCell.x, firstBodyCell.y);
  await page.waitForTimeout(150);
  const activeText = await page.evaluate(
    () => document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null
  );
  check(
    'inline fixture: active row keeps its raw markdown',
    typeof activeText === 'string' && activeText.includes('**bold**'),
    true
  );
}

/* ---- Wrapped rows: continuous separators + whole words -------------------
 * Reported bug 1: on a wrapped row the `│` glyph only exists on the first
 * visual line, so the separator after `data`/`engine` stopped there. The glyph
 * is now transparent chrome — it only holds the column open — and every row
 * carries one `.ty-table-rules` overlay that paints a 1px, full-height rule per
 * pipe (`background-size: 1px 100%`, `no-repeat`).
 *
 * Reported bug 2: `Option` broke into `Opti` / `on` because the column's word
 * floor was capped by `min(floor, share)`. Column widths are now "floor first,
 * then the rest": each column gets its longest word plus a slice of what is
 * left, so the floors and the pipes always add up to exactly the reading
 * measure and no word breaks unless the whole row is genuinely too narrow.
 *
 * These checks pin both: every word keeps a single rect, no cell is clipped,
 * every cell is at least its longest word wide, the rules cover the row's full
 * height (computed style, plus a pixel scan down the separator of a three-line
 * row), and a three-column table proves several separators at once.
 */
async function tableReport(lineNumbers) {
  const out = [];
  for (const n of lineNumbers) {
    await scrollToLineNumber(page, n);
    const row = await page.evaluate((lineNumber) => {
      const wordsOf = (cell) => {
        const words = [];
        const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let node;
        while ((node = walk.nextNode())) {
          const text = node.textContent ?? '';
          const re = /\S+/g;
          let m;
          while ((m = re.exec(text))) {
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            // A word split by a line break produces two client rects.
            words.push({ word: m[0], boxes: range.getClientRects().length });
          }
        }
        return words;
      };
      const widthOf = (cell, word) => {
        const cs = getComputedStyle(cell);
        const probe = document.createElement('span');
        probe.textContent = word;
        probe.style.cssText =
          'position:absolute;visibility:hidden;white-space:pre;' +
          `font-family:${cs.fontFamily};font-size:${cs.fontSize};` +
          `font-weight:${cs.fontWeight};font-style:${cs.fontStyle};` +
          `letter-spacing:${cs.letterSpacing}`;
        document.body.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      };

      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      const target = view.state.doc.line(lineNumber);
      const el = [
        ...document.querySelectorAll(
          '.cm-line.ty-table-header, .cm-line.ty-table-row'
        )
      ].find((node) => {
        let pos;
        try {
          pos = view.posAtDOM(node, 0);
        } catch {
          return false;
        }
        return pos >= target.from && pos <= target.to;
      });
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const overlay = el.querySelector('.ty-table-rules');
      const oRect = overlay.getBoundingClientRect();
      const oStyle = getComputedStyle(overlay);
      const positions = oStyle.backgroundPosition
        .split(',')
        .map((part) => parseFloat(part));
      return {
        line: lineNumber,
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
        cells: [...el.querySelectorAll('.ty-cell')].map((cell) => {
          const cRect = cell.getBoundingClientRect();
          const words = wordsOf(cell);
          const longest = words.reduce(
            (a, b) => (b.word.length > a.word.length ? b : a),
            { word: '', boxes: 1 }
          );
          return {
            text: cell.textContent ?? '',
            x: Math.round(cRect.x),
            top: cRect.top,
            width: cRect.width,
            scrollWidth: cell.scrollWidth,
            clientWidth: cell.clientWidth,
            broken: words.filter((w) => w.boxes > 1).map((w) => w.word),
            longestWord: longest.word,
            longestWidth: widthOf(cell, longest.word),
            align: getComputedStyle(cell).textAlign
          };
        }),
        rules: {
          top: oRect.top - rect.top,
          bottom: oRect.bottom - rect.bottom,
          height: oRect.height,
          left: oRect.left,
          image: oStyle.backgroundImage,
          size: oStyle.backgroundSize,
          repeat: oStyle.backgroundRepeat,
          positions
        },
        pipes: [...el.querySelectorAll('.ty-pipe')].map((pipe) => {
          const pRect = pipe.getBoundingClientRect();
          return {
            center: pRect.left + pRect.width / 2,
            width: pRect.width,
            color: getComputedStyle(pipe).color
          };
        })
      };
    }, n);
    if (row) out.push(row);
  }
  return out;
}

/** True when the row's rules are full-height, horizontal, and on the pipes. */
function rulesCoverRow(row) {
  const { rules, pipes } = row;
  if (rules.size.split(',').some((s) => s.trim().split(/\s+/)[1] !== '100%')) {
    return false;
  }
  if (rules.repeat !== 'no-repeat') return false;
  if (rules.image === 'none') return false;
  // One painted layer per pipe, no more and no fewer.
  if (rules.positions.length !== pipes.length || pipes.length === 0) return false;
  // Full height: the overlay starts at/above the row's top border box and ends
  // at/below its bottom border box, so consecutive rows' rules meet.
  if (rules.top > 0.5 || rules.bottom < -0.5) return false;
  // Each layer sits inside its own pipe's box (the glyph is 1ch wide).
  return rules.positions.every(
    (x, i) => Math.abs(x - (pipes[i].center - rules.left)) <= 2
  );
}

const CELL_PADDING = 14; // 7px on each side, inside the border-box width

function reportWrapped(label, rows, expectRows) {
  check(`${label}: header + body rows measured`, rows.length, expectRows);
  check(
    `${label}: every row keeps all its cells`,
    rows.every((row) => row.cells.length === rows[0].cells.length),
    true
  );
  const columns = rows[0].cells.length;
  const cells = rows.flatMap((row) => row.cells);
  const broken = cells.filter((cell) => cell.broken.length > 0);
  if (broken.length > 0) {
    failures.push(
      `${label}: words broken across lines: ${JSON.stringify(
        broken.map((c) => ({ text: c.text.trim(), words: c.broken }))
      )}`
    );
  } else {
    console.log(`ok - ${label}: no word is broken across lines`);
  }
  check(
    `${label}: no cell is clipped or ellipsized`,
    cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).length,
    0
  );
  // The column's hard minimum is its longest word over *every* row (the widest
  // cell may sit in the header), plus the 7px padding on each side.
  const columnFloors = Array.from({ length: columns }, (_, i) =>
    Math.max(...rows.map((row) => row.cells[i].longestWidth)) + CELL_PADDING
  );
  const narrow = [];
  rows.forEach((row) =>
    row.cells.forEach((cell, i) => {
      if (cell.clientWidth + 1 < columnFloors[i]) {
        narrow.push({
          column: i + 1,
          word: cell.longestWord,
          need: Math.round(columnFloors[i]),
          got: Math.round(cell.clientWidth)
        });
      }
    })
  );
  if (narrow.length > 0) {
    failures.push(
      `${label}: cells narrower than their column's longest word: ${JSON.stringify(narrow)}`
    );
  } else {
    console.log(
      `ok - ${label}: every cell is at least its column's longest word + padding wide ` +
        `(${columnFloors.map((f) => Math.round(f)).join('/')}px)`
    );
  }
  check(
    `${label}: rows never split between cells`,
    rows.filter(
      (row) =>
        Math.max(...row.cells.map((c) => c.top)) -
          Math.min(...row.cells.map((c) => c.top)) >
        1
    ).length,
    0
  );
  check(
    `${label}: rows are at least one line tall`,
    rows.every((row) => row.height >= row.lineHeight - 1),
    true
  );
  // Columns must still line up across header and body.
  check(
    `${label}: columns align across every row`,
    Array.from({ length: columns }, (_, i) =>
      new Set(rows.map((row) => row.cells[i].x)).size
    ).every((n) => n === 1),
    true
  );
  // The `│` glyphs are transparent chrome; the overlay is the only separator,
  // so a stray glyph would double the line on the first visual line.
  check(
    `${label}: the raw pipe glyph is invisible`,
    rows.every((row) => row.pipes.every((pipe) => pipe.color === 'rgba(0, 0, 0, 0)')),
    true
  );
  const uncovered = rows.filter((row) => !rulesCoverRow(row));
  if (uncovered.length > 0) {
    failures.push(
      `${label}: separator rules do not cover their row: ${JSON.stringify(
        uncovered.map((row) => ({
          height: Math.round(row.height),
          rules: row.rules,
          pipes: row.pipes.length
        }))
      )}`
    );
  } else {
    console.log(
      `ok - ${label}: one full-height rule per pipe on every row ` +
        `(${rows.map((r) => r.rules.positions.length).join('/')} per row)`
    );
  }
}

const wrapFixture = [
  '## Tables',
  '',
  '| Option | Description |',
  '| ------ | ----------- |',
  '| data   | path to data files to supply the data that will be passed into templates and more text that wraps. |',
  '| engine | engine to be used for processing templates with a long description that wraps too. |',
  '| ext    | extension to be used for destination files; this row is long enough that it keeps wrapping onto a third visual line inside the description column. |',
  '',
  'Tail line so the table is in preview state.'
].join('\n');

await page.setViewportSize({ width: 1100, height: viewportHeight });
await loadDoc(page, 'wrapped-table.md', wrapFixture);
// The fixture ends on a paragraph, so the end is off the table.
await focusEnd(page);
const wrapRowIndexes = await tableRowLines();

const wrapRows = await tableReport(wrapRowIndexes);
reportWrapped('wrapped fixture', wrapRows, 4);

const wrapCells = wrapRows.flatMap((row) => row.cells);
check(
  'wrapped fixture: `Option` renders unchanged in its cell',
  wrapCells.some((cell) => cell.text.trim() === 'Option'),
  true
);
check(
  'wrapped fixture: `engine` renders unchanged in its cell',
  wrapCells.some((cell) => cell.text.trim() === 'engine'),
  true
);
const tallRow = wrapRows.reduce((a, b) => (b.height > a.height ? b : a));
check(
  'wrapped fixture: the long row wraps onto three visual lines',
  tallRow.height > tallRow.lineHeight * 2.5,
  true
);
const wrapFitNow = await wrapFit();
check(
  'wrapped fixture: table fits the text column (no horizontal scroll)',
  wrapFitNow.scrollWidth <= wrapFitNow.clientWidth + 1,
  true
);
console.log(
  `note - wrapped fixture: column floors ` +
    `${wrapRows[0].cells
      .map(
        (c, i) =>
          `col${i + 1} "${c.longestWord}" ` +
          `>=${Math.round(Math.max(...wrapRows.map((r) => r.cells[i].longestWidth)) + CELL_PADDING)}px ` +
          `got ${Math.round(wrapRows[1].cells[i].clientWidth)}px`
      )
      .join(', ')}; row heights ` +
    `${wrapRows.map((r) => Math.round(r.height)).join(', ')}px ` +
    `(one line ${Math.round(tallRow.lineHeight)}px); rules ` +
    `${wrapRows
      .map((r) => `top ${r.rules.top.toFixed(1)}/bottom ${r.rules.bottom.toFixed(1)} of ${Math.round(r.height)}`)
      .join('; ')}`
);

/* Pixel scan: the strongest form of "no gap at line boundaries". Screenshot a
 * narrow strip around each separator and require a painted pixel on every
 * scanline, compared with the paper colour five pixels to its left
 * (theme-independent). */
async function separatorGaps(row) {
  // Re-scroll to the row and read fresh geometry: the report was collected row
  // by row, so the tall row may not currently sit where it was measured.
  await scrollToLineNumber(page, row.line);
  const geometry = await page.evaluate((lineNumber) => {
    const content = document.querySelector('.cm-content');
    const view =
      content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
    const target = view.state.doc.line(lineNumber);
    const el = [
      ...document.querySelectorAll(
        '.cm-line.ty-table-header, .cm-line.ty-table-row'
      )
    ].find((node) => {
      let pos;
      try {
        pos = view.posAtDOM(node, 0);
      } catch {
        return false;
      }
      return pos >= target.from && pos <= target.to;
    });
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      top: rect.top,
      height: rect.height,
      pipes: [...el.querySelectorAll('.ty-pipe')].map((pipe) => {
        const pRect = pipe.getBoundingClientRect();
        return { center: pRect.left + pRect.width / 2 };
      })
    };
  }, row.line);
  if (!geometry) return Number.POSITIVE_INFINITY;

  let gaps = 0;
  for (const pipe of geometry.pipes) {
    const clipX = Math.round(pipe.center) - 8;
    const strip = decodePng(
      await page.screenshot({
        clip: {
          x: clipX,
          y: Math.round(geometry.top),
          width: 16,
          height: Math.max(1, Math.round(geometry.height))
        }
      })
    );
    const sepCol = Math.round(pipe.center) - clipX;
    const paperCol = sepCol - 5;
    for (let y = 0; y < strip.height; y++) {
      const paper = luma(strip.pixel(paperCol, y));
      const painted = [sepCol - 1, sepCol, sepCol + 1].reduce(
        (best, x) => Math.max(best, Math.abs(luma(strip.pixel(x, y)) - paper)),
        0
      );
      if (painted < 2) gaps++;
    }
  }
  return gaps;
}

const tallGaps = await separatorGaps(tallRow);
check(
  `wrapped fixture: separator paints every scanline of the ${Math.round(
    tallRow.height
  )}px row`,
  tallGaps,
  0
);
console.log(
  `note - wrapped fixture: pixel scan of ${tallRow.pipes.length} separator(s) ` +
    `over ${Math.round(tallRow.height)}px: ${tallGaps} gap(s)`
);

/* Three wrapped columns: every inner pipe gets its own continuous rule. */
const threeColFixture = [
  '| Kind | Detail | Note |',
  '| --- | --- | --- |',
  '| alpha | a fairly long description that has to wrap across several visual lines inside this middle column, long enough to need a third line too | short |',
  '| beta | another long description that also has to wrap because the middle column is narrow, with enough words for three lines | tiny |',
  '',
  'Tail line so the table is in preview state.'
].join('\n');

await loadDoc(page, 'wrapped-three-col.md', threeColFixture);
await focusEnd(page);
const threeRowIndexes = await tableRowLines();

const threeRows = await tableReport(threeRowIndexes);
reportWrapped('three-column fixture', threeRows, 3);
check(
  'three-column fixture: two separators per row',
  threeRows.every((row) => row.rules.positions.length === 2),
  true
);
check(
  'three-column fixture: alignment is unchanged',
  threeRows.flatMap((row) => row.cells).every((cell) => cell.align === 'left'),
  true
);
const threeFit = await wrapFit();
check(
  'three-column fixture: table fits the text column (no horizontal scroll)',
  threeFit.scrollWidth <= threeFit.clientWidth + 1,
  true
);
const threeTall = threeRows.reduce((a, b) => (b.height > a.height ? b : a));
check(
  'three-column fixture: the long row wraps onto three visual lines',
  threeTall.height > threeTall.lineHeight * 2.5,
  true
);
const threeGaps = await separatorGaps(threeTall);
check(
  `three-column fixture: both separators paint every scanline of the ${Math.round(
    threeTall.height
  )}px row`,
  threeGaps,
  0
);
console.log(
  `note - three-column fixture: row heights ` +
    `${threeRows.map((r) => Math.round(r.height)).join(', ')}px; ` +
    `separator x ${threeRows[1].rules.positions.map((x) => `${x}px`).join(', ')}; ` +
    `pixel gaps ${threeGaps}`
);

await page.close();
await browser.close();

process.exit(finish({ errors, failures }));

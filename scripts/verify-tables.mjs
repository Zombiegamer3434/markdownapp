// Headless regression check for GFM table styling + task checkbox toggles.
// Run: npm run dev  (in another shell)  then: node scripts/verify-tables.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

const errors = [];
const failures = [];

const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.click('.cm-content');
await page.waitForTimeout(100);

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
await page.evaluate(async (lines) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('tables.md', lines.join('\n'));
}, docLines);
await page.waitForTimeout(400);

// Park the caret on the final task row so the table is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// The caret is on the last task row, so the whole table is inactive.
const tableState = await page.evaluate(() => {
  const delim = document.querySelector('.cm-line.ty-table-delim');
  return {
    header: document.querySelectorAll('.cm-line.ty-table-header').length,
    delim: document.querySelectorAll('.cm-line.ty-table-delim').length,
    rows: document.querySelectorAll('.cm-line.ty-table-row').length,
    first: document.querySelectorAll('.cm-line.ty-table-first').length,
    last: document.querySelectorAll('.cm-line.ty-table-last').length,
    pipes: document.querySelectorAll('.cm-line .ty-pipe').length,
    cells: document.querySelectorAll('.cm-line .ty-cell').length,
    delimHeight: delim ? delim.getBoundingClientRect().height : -1
  };
});

check('one table header', tableState.header, 1);
check('one hidden delimiter row', tableState.delim, 1);
check('two body rows (fenced table ignored)', tableState.rows, 2);
check('one top-rounded row', tableState.first, 1);
check('one bottom-rounded row', tableState.last, 1);
if (tableState.pipes < 1) failures.push(`expected .ty-pipe widgets, got ${tableState.pipes}`);
if (tableState.cells < 1) failures.push(`expected .ty-cell marks, got ${tableState.cells}`);
check('delimiter row collapses to zero height', Math.round(tableState.delimHeight), 0);

// Columns must line up even though the source cells have different widths —
// the fixed per-column `ch` width is what guarantees this.
const alignment = await page.evaluate(() => {
  const rows = [
    ...document.querySelectorAll('.cm-line.ty-table-header, .cm-line.ty-table-row')
  ];
  return rows.map((row) => ({
    cells: [...row.querySelectorAll('.ty-cell')].map((c) =>
      Math.round(c.getBoundingClientRect().x)
    ),
    pipes: row.querySelectorAll('.ty-pipe').length
  }));
});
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
async function rowGeometry() {
  return page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll('.cm-line.ty-table-header, .cm-line.ty-table-row')
    ];
    return rows.map((row) => {
      const style = getComputedStyle(row);
      const cells = [...row.querySelectorAll('.ty-cell')];
      return {
        height: row.getBoundingClientRect().height,
        lineHeight: parseFloat(style.lineHeight),
        cellCount: cells.length,
        tops: cells.map((cell) => cell.getBoundingClientRect().top)
      };
    });
  });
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

const normalGeometry = await rowGeometry();
check('fixture header + body rows measured', normalGeometry.length, 3);
checkRowGeometry('normal width', normalGeometry);

// `:--:` in the delimiter row must reach the rendered cells.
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
    await page.keyboard.press('Control+Enter');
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
async function measureCells() {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.cm-line.ty-table-header .ty-cell, .cm-line.ty-table-row .ty-cell'
      )
    ].map((cell) => ({
      text: cell.textContent ?? '',
      scrollWidth: cell.scrollWidth,
      clientWidth: cell.clientWidth
    }))
  );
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

await page.evaluate(async (content) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('wide-table.md', content);
}, wideContent);
await page.waitForTimeout(400);
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const wideCells = await measureCells();
check('wide table renders six cells', wideCells.length, 6);
const clipped = wideCells.filter((c) => c.scrollWidth > c.clientWidth + 1);
if (clipped.length > 0) {
  failures.push(`cells are clipped at normal width: ${JSON.stringify(clipped)}`);
} else {
  console.log('ok - no table cell is clipped or ellipsized at normal width');
}
const wideGeometry = await rowGeometry();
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
await page.setViewportSize({ width: 360, height: 800 });
await page.waitForTimeout(400);
const narrowCells = await measureCells();
const narrowClipped = narrowCells.filter((c) => c.scrollWidth > c.clientWidth + 1);
check('narrow viewport still measures every cell', narrowCells.length, 6);
if (narrowClipped.length > 0) {
  failures.push(`cells are clipped at narrow width: ${JSON.stringify(narrowClipped)}`);
} else {
  console.log('ok - no table cell is clipped or ellipsized at narrow width');
}
const narrowGeometry = await rowGeometry();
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

await page.setViewportSize({ width: 1100, height: 900 });
await page.evaluate(async (content) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('user-wide-table.md', content);
}, userFixture);
await page.waitForTimeout(400);
await page.click('.cm-content');
// The fixture ends on a table row; park the caret on the heading instead so
// every header and body row is in preview state.
await page.keyboard.press('Control+Home');
await page.waitForTimeout(300);

async function measureTableRows() {
  return page.evaluate(() =>
    [...document.querySelectorAll('.cm-line.ty-table-header, .cm-line.ty-table-row')].map(
      (row) => {
        const rect = row.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(row).lineHeight);
        return {
          height: rect.height,
          right: rect.right,
          lineHeight,
          whiteSpace: getComputedStyle(row).whiteSpace,
          cells: [...row.querySelectorAll('.ty-cell')].map((cell) => {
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
      }
    )
  );
}

const userRows = await measureTableRows();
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
await page.setViewportSize({ width: 800, height: 900 });
await page.waitForTimeout(400);
const narrowUserRows = await measureTableRows();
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

await page.setViewportSize({ width: 1100, height: 900 });
await page.evaluate(async (content) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('inline-cells.md', content);
}, inlineFixture);
await page.waitForTimeout(400);
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const inlineTable = await page.evaluate(() => {
  const rows = [
    ...document.querySelectorAll('.cm-line.ty-table-header, .cm-line.ty-table-row')
  ];
  return rows.map((row) => {
    return {
      text: row.textContent ?? '',
      pipes: row.querySelectorAll('.ty-pipe').length,
      cells: [...row.querySelectorAll('.ty-cell')].map((cell) => {
        const rect = cell.getBoundingClientRect();
        const code = cell.querySelector('.ty-code');
        const strong = [...cell.querySelectorAll('*')].some(
          (el) =>
            Number(getComputedStyle(el).fontWeight) >= 600 &&
            (el.textContent ?? '').includes('bold')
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
  });
});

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

await page.close();

await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

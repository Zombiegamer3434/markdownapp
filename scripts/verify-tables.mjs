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

/* ---- Cell width / ellipsis ----------------------------------------------
 * Cells are fixed-width inline blocks with `white-space: pre` and
 * `text-overflow: ellipsis`. That is only safe because the column width is
 * computed from the widest raw cell in the table. These checks pin that: every
 * cell's content must fit (scrollWidth <= clientWidth). If a column is narrower
 * than its content the browser silently ellipsizes it, which is the failure.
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
  failures.push(
    `cells are silently ellipsized at normal width: ${JSON.stringify(clipped)}`
  );
} else {
  console.log('ok - no table cell is ellipsized at normal width');
}

// Narrow viewport: the styled-source table cannot wrap, so the row itself may
// overflow the shell. That is documented, expected behaviour (the alternative
// is a broken grid). What must NOT happen is a per-cell silent ellipsis.
await page.setViewportSize({ width: 360, height: 800 });
await page.waitForTimeout(400);
const narrowCells = await measureCells();
const narrowClipped = narrowCells.filter((c) => c.scrollWidth > c.clientWidth + 1);
check('narrow viewport still measures every cell', narrowCells.length, 6);
if (narrowClipped.length > 0) {
  failures.push(
    `cells are silently ellipsized at narrow width: ${JSON.stringify(narrowClipped)}`
  );
} else {
  console.log('ok - no table cell is ellipsized at narrow width');
}

const narrowOverflow = await page.evaluate(() => {
  const row = document.querySelector('.cm-line.ty-table-row');
  return {
    viewport: window.innerWidth,
    rowRight: row ? row.getBoundingClientRect().right : null
  };
});
if (narrowOverflow.rowRight !== null && narrowOverflow.rowRight > narrowOverflow.viewport) {
  console.log(
    `note - at ${narrowOverflow.viewport}px wide the table row overflows the viewport ` +
      '(styled source does not wrap); the shell clips the right edge. Cells themselves ' +
      'stay un-ellipsized, which is what this check pins.'
  );
}

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

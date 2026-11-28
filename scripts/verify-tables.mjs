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

await page.keyboard.press('Control+a');
for (let i = 0; i < docLines.length; i++) {
  if (i > 0) await page.keyboard.press('Enter');
  await page.keyboard.type(docLines[i]);
}
await page.waitForTimeout(200);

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

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

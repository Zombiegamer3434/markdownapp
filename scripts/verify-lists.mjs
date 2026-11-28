// Headless regression check for list editing:
// - Enter on an empty item de-nests one level, then exits the list
// - normal/task continuation and fenced-code literals are untouched
// - ordered markers and content columns line up in preview and on the raw caret line
// Run: npm run dev  (in another shell)  then: node scripts/verify-lists.mjs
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

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(
      `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

let docCount = 0;

/** Load a fixture through the tab API; typing would rewrite list fixtures. */
async function loadDoc(content) {
  docCount += 1;
  await page.evaluate(
    async ({ name, text }) => {
      if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
      await window.__whisperTabs.openDoc(name, text);
    },
    { name: `lists-${docCount}.md`, text: content }
  );
  await page.waitForTimeout(300);
  await page.click('.cm-content');
  await page.waitForTimeout(50);
}

/** Put the caret at the end of a zero-based line. */
async function caretOn(lineIndex) {
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < lineIndex; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.waitForTimeout(100);
}

function readDoc() {
  return page.evaluate(() => window.__whisperTabs.editorText());
}

async function enter() {
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
}

/* ---- 1/2. Nested empty item: de-nest once, then exit ---- */

await loadDoc('- one\n  - nested\n  - nested2\n- last');
await caretOn(1);
await enter(); // continue `  - nested` with an empty nested item
check(
  'nested item continues as an empty nested item',
  await readDoc(),
  '- one\n  - nested\n  - \n  - nested2\n- last'
);

await enter(); // empty nested item must de-nest exactly one level
check(
  'second Enter de-nests one level without a stray line',
  await readDoc(),
  '- one\n  - nested\n- \n  - nested2\n- last'
);

await enter(); // now outermost: leave the list
check(
  'de-nested item exits the list',
  await readDoc(),
  '- one\n  - nested\n\n  - nested2\n- last'
);

/* ---- 3. Top-level empty item exits the list ---- */

await loadDoc('- one\n- ');
await caretOn(1);
await enter();
check('top-level empty item exits the list', await readDoc(), '- one\n');

/* ---- 4. Normal and task items still continue ---- */

await loadDoc('- a');
await caretOn(0);
await enter();
check('non-empty bullet still continues', await readDoc(), '- a\n- ');

await loadDoc('- [ ] a');
await caretOn(0);
await enter();
check('task item still continues', await readDoc(), '- [ ] a\n- [ ] ');

/* ---- 5. A list-looking line inside a fence stays literal ---- */

await loadDoc('```\n- \n```');
await caretOn(1);
await enter();
check(
  'empty list marker inside a fence is untouched',
  await readDoc(),
  '```\n- \n\n```'
);

/* ---- 6. Ordered marker/content alignment ---- */

/**
 * Measure the first marker character and the first content character on every
 * line. DOM text is used (not the semantic doc) because previewed numbers stay
 * in the source and their x reflects the actual rendered column.
 */
function measureLines() {
  return page.evaluate(() => {
    function charRects(line) {
      const chars = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const value = node.textContent ?? '';
        for (let i = 0; i < value.length; i++) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          chars.push({ ch: value[i], x: rect.left });
        }
      }
      return chars;
    }

    return [...document.querySelectorAll('.cm-line')].map((line) => {
      const text = line.textContent ?? '';
      const chars = charRects(line);
      // `1.` / `10.`, including the whitespace that follows the marker.
      const match = /^([ \t]*)(\d{1,9}[.)])([ \t]+)/.exec(text);
      const marker = chars.findIndex((c) => c.ch !== ' ' && c.ch !== '\t');
      const content = match ? chars[match[0].length] : null;
      return {
        text,
        cls: line.className,
        markerX: marker >= 0 ? chars[marker].x : null,
        contentX: content ? content.x : null
      };
    });
  });
}

function spread(values) {
  const valid = values.filter((v) => typeof v === 'number');
  if (valid.length < 2) return Infinity;
  return Math.max(...valid) - Math.min(...valid);
}

function checkAligned(name, rows) {
  check(`${name}: markers align`, spread(rows.map((r) => r.markerX)) <= 1, true);
  check(`${name}: content aligns`, spread(rows.map((r) => r.contentX)) <= 1, true);
}

// Caret on line 4 (`4. four`) so its raw line sits beside previewed rows and a
// two-digit `10.` marker is present.
await loadDoc('1. one\n2. two\n3. three\n4. four\n10. ten');
await caretOn(3);
let rows = await measureLines();
check('top fixture: caret line stays raw', rows[3]?.cls.includes('cm-activeLine'), true);
check('top fixture: every line is an ordered item', rows.every((r) => r.markerX !== null), true);
checkAligned('top fixture', rows);

// Nested ordered list; caret on the first nested row, which stays raw.
await loadDoc('1. one\n   1. nested\n   2. nested two\n2. two');
await caretOn(1);
rows = await measureLines();
check('nested fixture: caret line stays raw', rows[1]?.cls.includes('cm-activeLine'), true);

const topLevel = [rows[0], rows[3]];
const nestedLevel = [rows[1], rows[2]];
checkAligned('nested fixture top level', topLevel);
checkAligned('nested fixture nested level', nestedLevel);
check(
  'nested level is indented past the top level',
  (nestedLevel[1]?.markerX ?? 0) > (topLevel[0]?.markerX ?? 0) + 1,
  true
);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

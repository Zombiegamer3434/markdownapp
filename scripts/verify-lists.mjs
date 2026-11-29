// Headless regression check for list editing:
// - Enter on an empty item de-nests one level, then exits the list
// - normal/task continuation and fenced-code literals are untouched
// - ordered markers stay raw, the source indent is hidden, and content follows
//   the marker instead of a reserved column
// Run: npm run dev  (in another shell)  then: node scripts/verify-lists.mjs
import {
  finish,
  loadDoc as loadHarnessDoc,
  MOD,
  scrollToLine,
  start,
  waitForRenderedCount
} from './lib/harness.mjs';

const { browser, page, errors, failures, check } = await start();

let docCount = 0;

/** Load a fixture through the tab API; typing would rewrite list fixtures. */
async function loadDoc(content) {
  docCount += 1;
  await loadHarnessDoc(page, `lists-${docCount}.md`, content);
  await page.waitForTimeout(300);
  await page.click('.cm-content');
  await page.waitForTimeout(50);
}

/** Put the caret at the end of a zero-based line. */
async function caretOn(lineIndex) {
  await page.keyboard.press(`${MOD}+Home`);
  for (let i = 0; i < lineIndex; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.waitForTimeout(100);
  // Wait for the caret to actually land on the requested line: a missed
  // shortcut used to surface as a silently wrong measurement.
  await page.waitForFunction(
    (index) => {
      const source = window.__whisperTabs.editorText().split('\n')[index] ?? '';
      return (document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null) === source;
    },
    lineIndex,
    { timeout: 3000 }
  );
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

/* ---- 6. Ordered marker rendering ---- */

/**
 * Measure every rendered character's left edge per line. DOM text (not the
 * semantic doc) is used because the previewed marker is still source text and
 * its x reflects the actual rendered column.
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

    const em = Number.parseFloat(
      getComputedStyle(document.querySelector('.cm-content')).fontSize
    );

    return {
      em,
      rows: [...document.querySelectorAll('.cm-line')].map((line) => {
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
          contentX: content ? content.x : null,
          // Advance width of the leading digit: equal across rows iff the font
          // is using tabular figures (which is what keeps content aligned).
          digitAdvance: chars.length > 1 ? chars[1].x - chars[0].x : null,
          // Width of the raw marker plus its trailing space, in px.
          markerWidth:
            marker >= 0 && content ? content.x - chars[marker].x : null
        };
      })
    };
  });
}

function spread(values) {
  const valid = values.filter((v) => typeof v === 'number');
  if (valid.length < 2) return Infinity;
  return Math.max(...valid) - Math.min(...valid);
}

/**
 * Raw `1.` markers inherit the font's digit widths. With tabular figures the
 * content column is identical; with proportional digits it can only be as
 * aligned as the glyphs allow. Detect which mode the font is in instead of
 * pretending macOS and Linux render the same width.
 */
function contentTolerance(rows, em) {
  const advances = rows
    .map((r) => r.digitAdvance)
    .filter((v) => typeof v === 'number');
  const tabular = advances.length >= 2 && spread(advances) <= 0.05;
  if (!tabular) {
    console.log('note: proportional digits in this font; content tolerance is 0.4em');
  }
  return tabular ? 1 : em * 0.4;
}

function isSingleDigit(row) {
  return /^\d[.)][ \t]/.test(row.text.trim());
}

function isMultiDigit(row) {
  return /^\d{2,}[.)][ \t]/.test(row.text.trim());
}

// Caret on `9. nine` so its raw line sits beside previewed rows, and a
// two-digit `10.` marker is present.
await loadDoc('1. one\n2. two\n3. three\n9. nine\n10. ten');
await caretOn(3);
// Measure the whole fixture as one block: scroll it into view and prove every
// row rendered rather than trusting the viewport to be tall enough.
await scrollToLine(page, '9. nine');
await waitForRenderedCount(page, 5);
let measured = await measureLines();
let rows = measured.rows;
const em = measured.em;
const scale = (n) => Number(n.toFixed(2));
check('top fixture: caret line stays raw', rows[3]?.cls.includes('cm-activeLine'), true);
check('top fixture: every line is an ordered item', rows.every((r) => r.markerX !== null), true);
check(
  'top fixture: ordered rows keep the raw `1.` marker',
  rows.filter((r) => !r.cls.includes('cm-activeLine')).every((r) => /^\d{1,9}[.)][ \t]/.test(r.text)),
  true
);
check(
  'top fixture: raw caret marker aligns with previewed markers',
  Math.abs(rows[3].markerX - rows[0].markerX) <= 1,
  true
);
const singles = rows.filter(isSingleDigit);
const double = rows.find(isMultiDigit);
check(
  'top fixture: single-digit content aligns',
  spread(singles.map((r) => r.contentX)) <= contentTolerance(singles, em),
  true
);
check(
  'top fixture: `10.` marker starts in the same column',
  double !== undefined && Math.abs(double.markerX - singles[0].markerX) <= 1,
  true
);
// No reserved column: content follows the raw marker text. `-2.1em` of hanging
// indent would leave ~1.95em between marker and content on a `1.` row.
check(
  `top fixture: content follows the raw marker (gap ${scale(singles[0].markerWidth)}px < 1.5em)`,
  singles.every((r) => r.markerWidth <= em * 1.5),
  true
);
// `10.` is exactly one raw digit wider than `1.`, not a fixed marker column.
const extra = double ? double.markerWidth - singles[0].markerWidth : NaN;
check(
  `top fixture: \`10.\` content is one digit wider (${scale(extra)}px)`,
  extra >= em * 0.35 && extra <= em * 0.75,
  true
);

// Nested ordered list; caret on the outermost last row so both nested rows are
// previewed (a nested raw caret line shows its real spaces by design).
await loadDoc('1. one\n   1. nested\n   2. nested two\n2. two');
await caretOn(3);
await scrollToLine(page, '2. two');
await waitForRenderedCount(page, 4);
measured = await measureLines();
rows = measured.rows;
const nestedEm = measured.em;
check('nested fixture: caret line stays raw', rows[3]?.cls.includes('cm-activeLine'), true);
check(
  'nested fixture: indent is hidden in previewed rows',
  rows.slice(0, 3).every((r) => !/^[ \t]/.test(r.text)),
  true
);
check(
  'nested fixture: markers stay raw',
  rows.slice(0, 3).every((r) => /^\d{1,9}[.)][ \t]/.test(r.text)),
  true
);
const topLevel = [rows[0]];
const nestedLevel = [rows[1], rows[2]];
check('nested fixture top level: marker aligns', Math.abs(rows[0].markerX - rows[3].markerX) <= 1, true);
check('nested fixture: nested markers align', spread(nestedLevel.map((r) => r.markerX)) <= 1, true);
check(
  'nested fixture: nested content aligns',
  spread(nestedLevel.map((r) => r.contentX)) <=
    Math.max(1.5, contentTolerance(nestedLevel, em)),
  true
);
// Each hidden source space pulls the marker in by 0.5em, so a 3-space nested
// item starts exactly 1.5em past the top level.
const nestedOffset = nestedLevel[0].markerX - topLevel[0].markerX;
check(
  `nested fixture: nesting step is 3 x 0.5em (${scale(nestedOffset)}px)`,
  Math.abs(nestedOffset - nestedEm * 1.5) <= 1,
  true
);
check(
  'nested fixture: nested content follows its raw marker',
  nestedLevel.every((r) => r.markerWidth <= nestedEm * 1.5),
  true
);

await page.close();
await browser.close();

process.exit(finish({ errors, failures }));

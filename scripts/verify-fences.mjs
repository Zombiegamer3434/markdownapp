// Headless regression check for fenced-code ergonomics:
// - content rows keep their `.ty-codeblock` surface while the caret is on them
// - no height/background jump when the caret enters the block
// - delimiters stay collapsed until the caret is on them
// Run: npm run dev  (in another shell)  then: node scripts/verify-fences.mjs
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

function near(name, actual, expected, tolerance = 1) {
  if (typeof actual === 'number' && Math.abs(actual - expected) <= tolerance) {
    console.log(`ok - ${name} (${actual.toFixed(2)}px)`);
  } else {
    failures.push(
      `${name}: expected ${expected} ±${tolerance}px, got ${JSON.stringify(actual)}`
    );
  }
}

function isOpaque(color) {
  return !!color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)';
}

/** Wait for the caret to land on `text`; fixed sleeps are flaky under load. */
async function waitForActive(text) {
  await page
    .waitForFunction(
      (t) => document.querySelector('.cm-line.cm-activeLine')?.textContent === t,
      text,
      { timeout: 2500 }
    )
    .catch(() => {});
  await page.waitForTimeout(100);
}

// The fixture is loaded through the tab test API: typing would trigger markdown
// list/block continuation and corrupt the fence.
const content = [
  'Prose before the block.',
  '',
  '```ts',
  'const first = 1;',
  'const second = 2;',
  'const third = 3;',
  '```',
  '',
  'Prose after the block.'
].join('\n');

await page.evaluate(async (c) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('fences.md', c);
}, content);
await page.waitForTimeout(400);

// Park the caret on the trailing prose so the whole block is inactive.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

function readState() {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('.cm-line')];
    const code = rows.filter((l) => l.classList.contains('ty-codeblock'));
    const fences = rows.filter((l) => l.classList.contains('ty-fence'));
    const prose = rows.find(
      (l) =>
        !l.classList.contains('ty-codeblock') && !l.classList.contains('ty-fence')
    );
    const active = document.querySelector('.cm-line.cm-activeLine');
    return {
      codeText: code.map((l) => l.textContent),
      codeHeight: code.map((l) => l.getBoundingClientRect().height),
      codeBg: code.map((l) => getComputedStyle(l).backgroundColor),
      codeFont: code.map((l) => getComputedStyle(l).fontFamily),
      codePadding: code.map((l) => getComputedStyle(l).paddingLeft),
      codeLineHeight: code.map((l) => getComputedStyle(l).lineHeight),
      codeFontSize: code.map((l) => getComputedStyle(l).fontSize),
      proseLineHeight: prose ? getComputedStyle(prose).lineHeight : null,
      proseFontSize: prose ? getComputedStyle(prose).fontSize : null,
      first: rows.filter((l) => l.classList.contains('ty-codeblock-first')).length,
      last: rows.filter((l) => l.classList.contains('ty-codeblock-last')).length,
      fenceCount: fences.length,
      fenceHeight: fences.map((l) => l.getBoundingClientRect().height),
      fenceText: fences.map((l) => l.textContent ?? ''),
      active: active
        ? {
            text: active.textContent ?? '',
            isCode: active.classList.contains('ty-codeblock'),
            isFence: active.classList.contains('ty-fence'),
            height: active.getBoundingClientRect().height,
            bg: getComputedStyle(active).backgroundColor,
            font: getComputedStyle(active).fontFamily,
            padding: getComputedStyle(active).paddingLeft
          }
        : null
    };
  });
}

const inactive = await readState();

check('three content rows carry .ty-codeblock', inactive.codeText.length, 3);
check(
  'content rows are the code lines',
  inactive.codeText.join('|'),
  'const first = 1;|const second = 2;|const third = 3;'
);
check('first content row is rounded', inactive.first, 1);
check('last content row is rounded', inactive.last, 1);
if (!inactive.codeBg.every(isOpaque)) {
  failures.push(`inactive code rows should have a background: ${inactive.codeBg.join(', ')}`);
} else {
  console.log('ok - inactive code rows have an opaque background');
}

// Line-height drift: code rows used to hard-code 1.6 while the editor used
// 1.75, so a block could resize relative to prose (and on caret entry if the
// class ever dropped). Assert both ratios match the editor line-height.
const ratio = (lineHeight, fontSize) =>
  parseFloat(lineHeight) / parseFloat(fontSize);
const codeRatio = ratio(inactive.codeLineHeight[0], inactive.codeFontSize[0]);
const proseRatio = ratio(inactive.proseLineHeight, inactive.proseFontSize);
near('code rows use the editor line-height ratio', codeRatio, 1.75, 0.02);
near('prose uses the same line-height ratio', proseRatio, codeRatio, 0.02);

// Both delimiters collapse while the caret is outside the block.
check('both delimiter rows are collapsed', inactive.fenceCount, 2);
if (inactive.fenceHeight.some((h) => h > 1)) {
  failures.push(`collapsed delimiters should be sub-pixel tall: ${inactive.fenceHeight.join(', ')}`);
}
if (inactive.fenceText.some((t) => t.includes('`'))) {
  failures.push(`delimiter source leaked into the preview: ${inactive.fenceText.join(' | ')}`);
}

const middleIndex = 1;
const inactiveHeight = inactive.codeHeight[middleIndex];

// Click the middle code row, which becomes the caret line.
const target = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.cm-line.ty-codeblock')][1];
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: r.left + 40, y: r.top + r.height / 2 };
});
if (!target) {
  failures.push('no middle code row found to click');
} else {
  await page.mouse.click(target.x, target.y);
  await waitForActive('const second = 2;');
}

const active = (await readState()).active;
check('clicked row is the active line', active?.text, 'const second = 2;');
check('active content row keeps .ty-codeblock', active?.isCode, true);
check('active row keeps the inactive background', active?.bg, inactive.codeBg[middleIndex]);
check('active row keeps the code font', active?.font, inactive.codeFont[middleIndex]);
check('active row keeps the code padding', active?.padding, inactive.codePadding[middleIndex]);
if (!isOpaque(active?.bg)) {
  failures.push(`active code row background is transparent: ${active?.bg}`);
}
near('active row keeps its inactive height', active?.height, inactiveHeight);

// A fully collapsed row has no hit target, so reveal it the way the app does:
// a selection spanning the row marks it active (activeLineNumbers is range
// based). Once revealed it has height and can be clicked normally.
await page.keyboard.press('Control+Home');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Shift+ArrowDown');
// Wait until the selection actually reveals the opener before measuring it.
await page
  .waitForFunction(
    () =>
      [...document.querySelectorAll('.cm-line')].some(
        (l) =>
          (l.textContent ?? '').startsWith('`') &&
          l.getBoundingClientRect().height > 10
      ),
    null,
    { timeout: 2500 }
  )
  .catch(() => {});
await page.waitForTimeout(100);

const openState = await readState();
check('selection reveals only the opening delimiter', openState.fenceCount, 1);

const openRow = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.cm-line')].find((l) =>
    l.textContent.startsWith('`')
  );
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return {
    text: row.textContent,
    height: r.height,
    x: r.left + 24,
    y: r.top + r.height / 2
  };
});
check('opening delimiter shows its raw source', openRow?.text, '```ts');
if (!openRow || openRow.height < 10) {
  failures.push(`revealed opening delimiter has no height: ${openRow?.height}`);
} else {
  console.log(`ok - revealed opening delimiter is ${openRow.height.toFixed(1)}px tall`);
}

// Clicking the now-visible delimiter puts the caret on it; it must stay raw.
if (openRow) {
  await page.mouse.click(openRow.x, openRow.y);
  await waitForActive('```ts');
}
const onOpen = (await readState()).active;
check('caret on the opening delimiter keeps it raw', onOpen?.text, '```ts');
check('caret line is not collapsed', onOpen?.isFence, false);

// Same dance for the closing delimiter from the blank line below the block.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.keyboard.press('ArrowUp');
await page.keyboard.press('Shift+ArrowUp');
await page
  .waitForFunction(
    () =>
      [...document.querySelectorAll('.cm-line')].some(
        (l) => l.textContent === '```' && l.getBoundingClientRect().height > 10
      ),
    null,
    { timeout: 2500 }
  )
  .catch(() => {});
await page.waitForTimeout(100);

const closeRow = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.cm-line')].find(
    (l) => l.textContent === '```'
  );
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return {
    height: r.height,
    x: r.left + 12,
    y: r.top + r.height / 2
  };
});
if (!closeRow || closeRow.height < 10) {
  failures.push(`revealed closing delimiter has no height: ${closeRow?.height}`);
} else {
  console.log(`ok - revealed closing delimiter is ${closeRow.height.toFixed(1)}px tall`);
}
if (closeRow) {
  await page.mouse.click(closeRow.x, closeRow.y);
  await waitForActive('```');
}
const closeState = await readState();
check('caret on the closing delimiter keeps it raw', closeState.active?.text, '```');
check('caret line is not collapsed', closeState.active?.isFence, false);
check('opening delimiter collapses again', closeState.fenceCount, 1);
check('all content rows still carry .ty-codeblock', closeState.codeText.length, 3);

// Leaving the block must not change any content row height.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(250);
const back = await readState();
near('middle row height is stable after leaving the block', back.codeHeight[middleIndex], inactiveHeight);
check('delimiters collapse once the caret leaves', back.fenceCount, 2);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

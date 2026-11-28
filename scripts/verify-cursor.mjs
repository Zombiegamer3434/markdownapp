// Headless regression check for the editor's smooth caret.
// Run: npm run dev  (in another shell)  then: node scripts/verify-cursor.mjs
//
// Beyond "some animation happened", this asserts the overlay caret's real
// bounding box tracks the document: ArrowDown must move it down by roughly one
// line (and into the new active line's box), ArrowUp must bring it back.
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

const FIXTURE = [
  'alpha line',
  'bravo line',
  'charlie line',
  'delta line',
  'echo line'
].join('\n');

const readGeometry = (page) =>
  page.evaluate(() => {
    const caret = document.querySelector('.cm-smooth-cursor-layer .cm-cursor');
    const active = document.querySelector('.cm-line.cm-activeLine');
    const c = caret?.getBoundingClientRect();
    const a = active?.getBoundingClientRect();
    return {
      caret: c
        ? { top: c.top, bottom: c.bottom, left: c.left, height: c.height }
        : null,
      line: a
        ? { top: a.top, bottom: a.bottom, left: a.left, text: active.textContent }
        : null,
      transform: caret?.style.transform ?? null
    };
  });

async function inspect(colorScheme) {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, colorScheme });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForSelector('.cm-smooth-cursor-layer .cm-cursor', { timeout: 15000 });

  // Load through the tab API: a multi-line fixture is required to measure
  // vertical tracking at all.
  await page.evaluate(async (content) => {
    if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
    await window.__whisperTabs.openDoc('cursor.md', content);
  }, FIXTURE);
  await page.waitForTimeout(300);

  const state = await page.evaluate(() => {
    const editor = document.querySelector('.cm-editor');
    const cmLayer = document.querySelector('.cm-cursorLayer');
    const caret = document.querySelector('.cm-smooth-cursor-layer .cm-cursor');
    const activeLine = document.querySelector('.cm-activeLine');
    const cs = caret ? getComputedStyle(caret) : null;
    return {
      smoothActive: !!editor?.classList.contains('cm-smooth-cursor-active'),
      cmCursorHidden: cmLayer ? getComputedStyle(cmLayer).display === 'none' : false,
      caretCount: document.querySelectorAll('.cm-smooth-cursor-layer .cm-cursor').length,
      caretWidth: cs?.width ?? null,
      caretColor: cs?.backgroundColor ?? null,
      caretRadius: cs?.borderRadius ?? null,
      activeLineBg: activeLine ? getComputedStyle(activeLine).backgroundColor : 'none'
    };
  });

  await page.click('.cm-content');
  await page.keyboard.press('Control+Home');
  await page.waitForTimeout(300); // let the caret settle at the top
  const before = await readGeometry(page);

  // Sample the caret transform every frame while a real ArrowDown is pressed.
  // This proves the motion glides (multiple distinct transforms) *and* the
  // geometry checks below prove it lands on the next line, not somewhere else.
  await page.evaluate(() => {
    const caret = document.querySelector('.cm-smooth-cursor-layer .cm-cursor');
    window.__cursorSamples = [];
    window.__cursorDone = false;
    const start = performance.now();
    const tick = () => {
      window.__cursorSamples.push(caret?.style.transform ?? '');
      if (performance.now() - start < 400) requestAnimationFrame(tick);
      else window.__cursorDone = true;
    };
    requestAnimationFrame(tick);
  });

  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(
    () => document.querySelector('.cm-line.cm-activeLine')?.textContent === 'bravo line',
    null,
    { timeout: 3000 }
  );
  await page.waitForFunction(() => window.__cursorDone === true, null, { timeout: 5000 });
  await page.waitForTimeout(200); // settle the rAF glide

  const samples = await page.evaluate(() => window.__cursorSamples);
  const after = await readGeometry(page);

  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    () => document.querySelector('.cm-line.cm-activeLine')?.textContent === 'alpha line',
    null,
    { timeout: 3000 }
  );
  await page.waitForTimeout(300);
  const back = await readGeometry(page);

  await page.close();
  return {
    colorScheme,
    ...state,
    animatedPositions: new Set(samples).size,
    before,
    after,
    back,
    errors
  };
}

const light = await inspect('light');
const dark = await inspect('dark');
console.log(JSON.stringify({ light, dark }, null, 2));

const transparent = (bg) => bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent';

/** Caret box must sit inside the active line's box (small rounding slack). */
const insideLine = (g) =>
  !!g?.caret &&
  !!g.line &&
  g.caret.top >= g.line.top - 1 &&
  g.caret.bottom <= g.line.bottom + 1;

/** The caret actually moved down/up with the cursor, not just animated. */
const tracks = (g) =>
  !!g.before?.caret &&
  !!g.after?.caret &&
  !!g.back?.caret &&
  g.before?.line?.text === 'alpha line' &&
  g.after?.line?.text === 'bravo line' &&
  g.back?.line?.text === 'alpha line' &&
  g.after.caret.top > g.before.caret.top + 5 &&
  Math.abs(g.after.caret.left - g.before.caret.left) < 2 &&
  Math.abs(g.back.caret.top - g.before.caret.top) < 2 &&
  Math.abs(g.back.caret.left - g.before.caret.left) < 2 &&
  insideLine(g.before) &&
  insideLine(g.after) &&
  insideLine(g.back);

const common = (r) =>
  r.smoothActive &&
  r.cmCursorHidden &&
  r.caretCount >= 1 &&
  r.caretWidth === '2px' &&
  r.caretRadius === '0px' &&
  transparent(r.activeLineBg) &&
  r.animatedPositions >= 3 &&
  tracks(r) &&
  r.errors.length === 0;

const pass = common(light) && common(dark) && dark.caretColor === 'rgb(255, 255, 255)';
if (!pass) {
  console.log('light errors:', light.errors);
  console.log('dark errors:', dark.errors);
}
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
await browser.close();
process.exit(pass ? 0 : 1);

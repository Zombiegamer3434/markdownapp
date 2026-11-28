// Headless regression check for the task-list gutter:
// - bullet, ordered digits and the drawn checkbox all match body-text size
// - the rounded box fills and its tick animates without reflow
// - reduced motion drops the transition
// - a gutter click toggles the box without moving the caret
// Run: npm run dev  (in another shell)  then: node scripts/verify-tasks.mjs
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

function px(value) {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : NaN;
}

/** Every comma-separated time in a computed transition-duration. */
function durations(value) {
  return String(value)
    .split(',')
    .map((part) => px(part));
}

/** Uniform scale of a computed matrix/transform string (rotation preserves it). */
function transformScale(value) {
  if (!value || value === 'none') return 1;
  const nums = value.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  if (nums.length < 2) return NaN;
  return Math.hypot(nums[0], nums[1]);
}

const content = '- [ ] alpha\n- [x] beta\n- bullet\n1. numbered\n\ntail';

await page.evaluate(async (text) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('tasks.md', text);
}, content);
await page.waitForTimeout(400);

// Park the caret on the final line so every list row is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const measured = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.cm-line')];
  const byText = (text) =>
    lines.find((line) => (line.textContent ?? '').trim() === text) ?? null;
  const style = (el, pseudo, prop) =>
    el ? getComputedStyle(el, pseudo).getPropertyValue(prop) : null;

  const unchecked = byText('alpha');
  const checked = byText('beta');
  const bullet = byText('bullet');
  const ordered = lines.find((line) =>
    (line.textContent ?? '').includes('numbered')
  );
  const marker = ordered?.querySelector('.ty-ordered-marker') ?? null;

  const body = document.querySelector('.cm-content');
  const box = unchecked?.getBoundingClientRect() ?? null;

  return {
    bodyFont: body ? getComputedStyle(body).fontSize : null,
    lineFont: unchecked ? getComputedStyle(unchecked).fontSize : null,
    caretText:
      document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null,
    boxWidth: style(unchecked, '::before', 'width'),
    boxHeight: style(unchecked, '::before', 'height'),
    boxRadius: style(unchecked, '::before', 'border-radius'),
    boxPointer: style(unchecked, '::before', 'pointer-events'),
    boxCursor: style(unchecked, '::before', 'cursor'),
    uncheckedBg: style(unchecked, '::before', 'background-color'),
    checkedBg: style(checked, '::before', 'background-color'),
    checkedBorder: style(checked, '::before', 'border-color'),
    uncheckedTickOpacity: style(unchecked, '::after', 'opacity'),
    uncheckedTickTransform: style(unchecked, '::after', 'transform'),
    checkedTickOpacity: style(checked, '::after', 'opacity'),
    checkedTickTransform: style(checked, '::after', 'transform'),
    boxTransition: style(unchecked, '::before', 'transition-duration'),
    tickTransition: style(unchecked, '::after', 'transition-duration'),
    bulletFont: style(bullet, '::before', 'font-size'),
    orderedFont: ordered ? getComputedStyle(ordered).fontSize : null,
    orderedMarkerFont: marker ? getComputedStyle(marker).fontSize : null,
    alphaRect: box
      ? { left: box.left, top: box.top, height: box.height }
      : null,
    lineLeft: box ? box.left : null,
    boxRight: box
      ? box.left + Number.parseFloat(style(unchecked, '::before', 'width'))
      : null
  };
});

const bodyFont = px(measured.bodyFont);

/* ---- 1. The box reads at body-text size ---- */
check(
  'box width is one body em (±2px)',
  Math.abs(px(measured.boxWidth) - bodyFont) <= 2,
  true
);
check(
  'box height is one body em (±2px)',
  Math.abs(px(measured.boxHeight) - bodyFont) <= 2,
  true
);
check('box radius is 4px', measured.boxRadius, '4px');

/* ---- 2. Tick states ---- */
check('unchecked tick is hidden', px(measured.uncheckedTickOpacity), 0);
check(
  'unchecked tick is scaled down',
  transformScale(measured.uncheckedTickTransform) < 0.99,
  true
);
check('checked tick is visible', px(measured.checkedTickOpacity), 1);
check(
  'checked tick is full scale',
  Math.abs(transformScale(measured.checkedTickTransform) - 1) <= 0.01,
  true
);
check('unchecked box has no fill', measured.uncheckedBg, 'rgba(0, 0, 0, 0)');
check(
  'checked box fills with the accent',
  measured.checkedBg !== 'rgba(0, 0, 0, 0)',
  true
);

/* ---- 3. Motion, then reduced motion ---- */
const boxDurations = durations(measured.boxTransition);
const tickDurations = durations(measured.tickTransition);
check(
  'box has a transition',
  boxDurations.length > 0 && boxDurations.every((d) => d > 0),
  true
);
check(
  'tick has a transition',
  tickDurations.length > 0 && tickDurations.every((d) => d > 0),
  true
);

await page.emulateMedia({ reducedMotion: 'reduce' });
await page.waitForTimeout(100);
const reduced = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find(
    (el) => (el.textContent ?? '').trim() === 'alpha'
  );
  if (!line) return null;
  const style = (pseudo) =>
    getComputedStyle(line, pseudo).getPropertyValue('transition-duration');
  return { box: style('::before'), tick: style('::after') };
});
check(
  'reduced motion drops the box transition',
  durations(reduced?.box ?? '').every((d) => d === 0),
  true
);
check(
  'reduced motion drops the tick transition',
  durations(reduced?.tick ?? '').every((d) => d === 0),
  true
);
await page.emulateMedia({ reducedMotion: 'no-preference' });

/* ---- 4. Bullet and ordered digits match the body text ---- */
check(
  'bullet glyph is body-text size (±0.5px)',
  Math.abs(px(measured.bulletFont) - bodyFont) <= 0.5,
  true
);
check(
  'ordered digits are not smaller than body text',
  px(measured.orderedMarkerFont ?? measured.orderedFont) >= bodyFont - 0.5,
  true
);

/* ---- 5. A gutter click toggles without moving the caret ---- */
check('caret starts on the tail line', measured.caretText, 'tail');
check('box advertises the click', measured.boxPointer, 'auto');
check('box shows a pointer cursor', measured.boxCursor, 'pointer');
check(
  'box sits inside the 2.2em click gutter',
  measured.boxRight !== null &&
    measured.lineLeft !== null &&
    measured.boxRight <= measured.lineLeft + bodyFont * 2.2,
  true
);

if (!measured.alphaRect) {
  failures.push('could not locate the unchecked task row');
} else {
  await page.mouse.click(
    measured.alphaRect.left + bodyFont * 0.5,
    measured.alphaRect.top + measured.alphaRect.height / 2
  );
  await page.waitForTimeout(350);
}

const afterClick = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find(
    (el) => (el.textContent ?? '').trim() === 'alpha'
  );
  return {
    text: window.__whisperTabs.editorText(),
    caret:
      document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null,
    cls: line?.className ?? null
  };
});
check(
  'clicking the box checks the task',
  afterClick.text.startsWith('- [x] alpha'),
  true
);
check('clicking the box leaves the caret alone', afterClick.caret, 'tail');
check(
  'checked class appears on the clicked row',
  (afterClick.cls ?? '').includes('ty-task-done'),
  true
);

// The done row must animate to its final state, not just snap via a stale
// pseudo: the element persists and the class flip is what drives it.
const doneState = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find(
    (el) => (el.textContent ?? '').trim() === 'alpha'
  );
  if (!line) return null;
  const style = (pseudo, prop) =>
    getComputedStyle(line, pseudo).getPropertyValue(prop);
  return {
    bg: style('::before', 'background-color'),
    opacity: style('::after', 'opacity'),
    transform: style('::after', 'transform')
  };
});
check(
  'clicked box settles filled and ticked',
  doneState !== null &&
    doneState.bg !== 'rgba(0, 0, 0, 0)' &&
    px(doneState.opacity) === 1 &&
    Math.abs(transformScale(doneState.transform) - 1) <= 0.01,
  true
);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

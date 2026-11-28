// Headless regression check for the task-list gutter:
// - bullet, ordered digits and the drawn checkbox all match body-text size
// - the rounded box fills and its tick animates without reflow
// - reduced motion drops the transition
// - a gutter click toggles the box without moving the caret
// - the tick is white, thick, asymmetric (1.7x arms) and centred in the box,
//   in both the light and the dark theme, on a more vibrant accent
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

/** One computed `<time>` (`0.18s` or `180ms`) in milliseconds. */
function timeMs(value) {
  const match = /^\s*(-?[\d.]+)(ms|s)?\s*$/.exec(String(value));
  if (!match) return NaN;
  const n = Number.parseFloat(match[1]);
  return match[2] === 's' ? n * 1000 : n;
}

/** Every comma-separated time in a computed transition-duration/delay. */
function durations(value) {
  return String(value)
    .split(',')
    .map((part) => timeMs(part));
}

/** Uniform scale of a computed matrix/transform string (rotation preserves it). */
function transformScale(value) {
  if (!value || value === 'none') return 1;
  const nums = value.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  if (nums.length < 2) return NaN;
  return Math.hypot(nums[0], nums[1]);
}

/** `#rgb`, `#rrggbb` or `rgb()/rgba()` -> [r, g, b], or null. */
function parseRgb(value) {
  const text = String(value ?? '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const full =
      hex[1].length === 3
        ? [...hex[1]].map((c) => c + c).join('')
        : hex[1];
    return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  }
  const fn = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  return null;
}

/** WCAG relative luminance of an sRGB triplet. */
function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two sRGB triplets. */
function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const content = '- [ ] alpha\n- [x] beta\n- [ ] gamma\n- bullet\n1. numbered\n\ntail';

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
    boxTiming: style(unchecked, '::before', 'transition-timing-function'),
    tickTiming: style(unchecked, '::after', 'transition-timing-function'),
    tickDelay: style(unchecked, '::after', 'transition-delay'),
    bulletFont: style(bullet, '::before', 'font-size'),
    orderedFont: ordered ? getComputedStyle(ordered).fontSize : null,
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
const tickDelays = durations(measured.tickDelay);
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
// Fill/border ease-out at ~180ms; the tick uses easeInOutCubic at ~230ms and
// starts after the ~40ms fill lead.
check(
  'box transition is ~180ms',
  boxDurations.length > 0 && boxDurations.every((d) => d >= 170 && d <= 195),
  true
);
check(
  'tick transition is ~230ms',
  tickDurations.length > 0 && tickDurations.every((d) => d >= 220 && d <= 240),
  true
);
check(
  'box timing function is cubic-bezier(0.4, 0, 0.2, 1)',
  String(measured.boxTiming).replace(/\s+/g, '').includes('cubic-bezier(0.4,0,0.2,1)'),
  true
);
check(
  'tick timing function is cubic-bezier(0.65, 0, 0.35, 1)',
  String(measured.tickTiming).replace(/\s+/g, '').includes('cubic-bezier(0.65,0,0.35,1)'),
  true
);
check(
  'tick follows the ~40ms fill lead',
  tickDelays.length > 0 && tickDelays.every((d) => d >= 35 && d <= 45),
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
  px(measured.orderedFont) >= bodyFont - 0.5,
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

/* ---- 6. Tick geometry and accent, in both themes ---- */

// The tick lives on a checked preview row ('beta'), the same row that supplies
// the box it must be centred in; an unchecked row ('gamma') supplies the
// border-visible check. All rows sit at indent 0.
const ACCENT_BEFORE = { light: '#3273dc', dark: '#6aa1ff' };

/** Raw computed values for the box and tick pseudos, in viewport coordinates. */
async function measureTick() {
  return page.evaluate(() => {
    const num = (v) => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : NaN;
    };
    const lineFor = (text) =>
      [...document.querySelectorAll('.cm-line')].find(
        (el) => (el.textContent ?? '').trim() === text
      ) ?? null;
    const read = (text, pseudo) => {
      const el = lineFor(text);
      if (!el) return null;
      const s = getComputedStyle(el, pseudo);
      const host = el.getBoundingClientRect();
      const matrix = /matrix\(([^)]+)\)/.exec(s.transform);
      const origin = s.transformOrigin.split(' ').map(num);
      return {
        host: { left: host.left, top: host.top },
        left: num(s.left),
        top: num(s.top),
        width: num(s.width),
        height: num(s.height),
        boxSizing: s.boxSizing,
        borderTop: num(s.borderTopWidth),
        borderRight: num(s.borderRightWidth),
        borderBottom: num(s.borderBottomWidth),
        borderLeft: num(s.borderLeftWidth),
        borderColor: s.borderColor,
        opacity: num(s.opacity),
        transform: s.transform,
        matrix: matrix ? matrix[1].split(',').map(Number) : null,
        origin: { x: origin[0] || 0, y: origin[1] || 0 }
      };
    };
    const content = document.querySelector('.cm-content');
    return {
      font: content ? num(getComputedStyle(content).fontSize) : NaN,
      accent: getComputedStyle(document.documentElement)
        .getPropertyValue('--accent')
        .trim(),
      // Same row for box and tick, so the centring maths compares like with
      // like; the unchecked row only supplies its border.
      box: read('beta', '::before'),
      uncheckedBox: read('gamma', '::before'),
      tick: read('beta', '::after')
    };
  });
}

/** Border-box rect of a pseudo-element from its computed style. */
function borderBoxRect(pseudo) {
  const content = pseudo.boxSizing === 'content-box';
  return {
    x: pseudo.host.left + pseudo.left,
    y: pseudo.host.top + pseudo.top,
    w: content
      ? pseudo.width + pseudo.borderLeft + pseudo.borderRight
      : pseudo.width,
    h: content
      ? pseudo.height + pseudo.borderTop + pseudo.borderBottom
      : pseudo.height
  };
}

/** Axis-aligned bounds of a rotated rect, plus its rotation in degrees. */
function rotatedAabb(rect, matrix, origin) {
  if (!matrix) return { ...rect, angle: 0 };
  const [a, b, c, d, e, f] = matrix;
  const ox = rect.x + origin.x;
  const oy = rect.y + origin.y;
  const corners = [
    [0, 0],
    [rect.w, 0],
    [rect.w, rect.h],
    [0, rect.h]
  ].map(([dx, dy]) => {
    const px = rect.x + dx - ox;
    const py = rect.y + dy - oy;
    return [ox + a * px + c * py + e, oy + b * px + d * py + f];
  });
  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x,
    y,
    w: Math.max(...xs) - x,
    h: Math.max(...ys) - y,
    angle: (Math.atan2(b, a) * 180) / Math.PI
  };
}

const accentSamples = {};
for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForTimeout(120);
  const measuredTick = await measureTick();
  if (!measuredTick.box || !measuredTick.tick) {
    failures.push(`could not measure the task glyph in the ${scheme} theme`);
    continue;
  }

  const font = measuredTick.font;
  const box = borderBoxRect(measuredTick.box);
  const tickRect = borderBoxRect(measuredTick.tick);
  const tick = rotatedAabb(
    tickRect,
    measuredTick.tick.matrix,
    measuredTick.tick.origin
  );
  // Rotation pivots about the glyph's centre, so the ink and the layout box
  // share a centre; only the AABB needs the rotated bounds.
  const dx = tick.x + tick.w / 2 - (box.x + box.w / 2);
  const dy = tick.y + tick.h / 2 - (box.y + box.h / 2);
  const ratio = tickRect.h / tickRect.w;

  check(
    `${scheme}: tick is white`,
    measuredTick.tick.borderColor,
    'rgb(255, 255, 255)'
  );
  check(
    `${scheme}: tick stroke is at least 2px at a ${font}px font`,
    font >= 16 && px(measuredTick.tick.borderRight) >= 2,
    true
  );
  check(
    `${scheme}: tick arms are 1.7x (` +
      `${tickRect.w.toFixed(2)}px vs ${tickRect.h.toFixed(2)}px)`,
    Math.abs(ratio - 1.7) <= 0.15,
    true
  );
  check(
    `${scheme}: tick rotation is 35-45 degrees (${tick.angle.toFixed(1)})`,
    tick.angle >= 35 && tick.angle <= 45,
    true
  );
  check(
    `${scheme}: tick is centred in the box (` +
      `dx ${dx.toFixed(2)}px, dy ${dy.toFixed(2)}px)`,
    Math.abs(dx) <= 1 && Math.abs(dy) <= 1,
    true
  );
  check(
    `${scheme}: checked tick is drawn at full opacity`,
    measuredTick.tick.opacity,
    1
  );
  check(
    `${scheme}: tick sits inside the filled box`,
    tickRect.x >= box.x - 1 &&
      tickRect.y >= box.y - 1 &&
      tickRect.x + tickRect.w <= box.x + box.w + 1 &&
      tickRect.y + tickRect.h <= box.y + box.h + 1,
    true
  );
  check(
    `${scheme}: unchecked box keeps a visible border`,
    px(measuredTick.uncheckedBox.borderTop) > 0 &&
      measuredTick.uncheckedBox.borderColor !== 'rgba(0, 0, 0, 0)',
    true
  );

  // The accent has to be vibrant enough that a white tick reads on the fill,
  // which also keeps it readable as link text on the page background.
  const accent = parseRgb(measuredTick.accent);
  const before = parseRgb(ACCENT_BEFORE[scheme]);
  accentSamples[scheme] = measuredTick.accent;
  check(
    `${scheme}: accent changed from ${ACCENT_BEFORE[scheme]} (${measuredTick.accent})`,
    accent !== null &&
      before !== null &&
      accent.join() !== before.join(),
    true
  );
  check(
    `${scheme}: accent contrasts 3:1 or better with a white tick (` +
      `${accent ? contrastRatio(accent, [255, 255, 255]).toFixed(2) : 'n/a'})`,
    accent !== null && contrastRatio(accent, [255, 255, 255]) >= 3,
    true
  );
}
await page.emulateMedia({ colorScheme: 'light' });
// Both palettes must really have been exercised, not one cached value twice.
check(
  'light and dark accents differ',
  accentSamples.light !== undefined &&
    accentSamples.dark !== undefined &&
    accentSamples.light !== accentSamples.dark,
  true
);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

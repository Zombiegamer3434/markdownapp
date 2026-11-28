// Headless regression check for the settings panel, font picker and theme.
// Run: npm run dev  (in another shell)  then: node scripts/verify-settings.mjs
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

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(
      `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

const FIXTURE = [
  '# Heading one',
  '',
  'Body with `inline` code.',
  '',
  '```js',
  'const value = 1;',
  '```',
  '',
  'tail'
].join('\n');

async function waitForEditor() {
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForTimeout(150);
}

/** Load a known document and park the caret at the end (preview state). */
async function loadFixture() {
  await page.evaluate(async (content) => {
    if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
    await window.__whisperTabs.openDoc('settings.md', content);
  }, FIXTURE);
  await page.waitForTimeout(300);
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(300);
}

async function openPanel() {
  await page.click('.settings-btn');
  await page.waitForSelector('.settings-panel', { timeout: 5000 });
  // Let the 180ms entry settle before the test reads or clicks inside it.
  await page.waitForTimeout(220);
}

/**
 * Sample the panel's opacity/transform every frame while it opens, then let
 * the test decide whether motion was observed.
 */
async function samplePanelOpen() {
  await page.evaluate(() => {
    window.__panelMotion = { samples: [], done: false };
    const start = performance.now();
    const tick = () => {
      const panel = document.querySelector('.settings-panel');
      if (panel) {
        const cs = getComputedStyle(panel);
        window.__panelMotion.samples.push({
          opacity: Number.parseFloat(cs.opacity),
          transform: cs.transform
        });
      }
      if (performance.now() - start < 700) requestAnimationFrame(tick);
      else window.__panelMotion.done = true;
    };
    requestAnimationFrame(tick);
  });
  await page.click('.settings-btn');
  await page.waitForSelector('.settings-panel', { timeout: 5000 });
  await page.waitForFunction(() => window.__panelMotion.done, null, { timeout: 5000 });
  return page.evaluate(() => window.__panelMotion.samples);
}

async function closePanel() {
  await page.keyboard.press('Escape');
  await page.waitForSelector('.settings-panel', { state: 'detached', timeout: 5000 });
  await page.waitForTimeout(120);
}

const fontOf = (selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).fontFamily : null;
  }, selector);

const fontSize = (selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? Number.parseFloat(getComputedStyle(el).fontSize) : NaN;
  }, selector);

const themeState = () =>
  page.evaluate(() => ({
    attr: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.body).backgroundColor,
    scheme: getComputedStyle(document.documentElement).colorScheme
  }));

const AVENIR = '"Avenir Next", Avenir, "Helvetica Neue", sans-serif';
const MENLO = 'Menlo, Monaco, "DejaVu Sans Mono", monospace';
const DARK_BG = 'rgb(30, 30, 30)';
const LIGHT_BG = 'rgb(255, 255, 255)';

await page.goto(URL, { waitUntil: 'networkidle' });
await waitForEditor();
await loadFixture();

/* ---- 1. Gear opens, focus enters, Escape closes, focus returns ---- */
const openMotion = await samplePanelOpen();
check('panel fades in', openMotion.some((sample) => sample.opacity < 0.99), true);
check('panel scales in', openMotion.some((sample) => sample.transform !== 'none'), true);
const focusInPanel = await page.evaluate(() => {
  const panel = document.querySelector('.settings-panel');
  const active = document.activeElement;
  return !!panel && !!active && (active === panel || panel.contains(active));
});
check('gear button opens the settings panel', true, true);
check('focus moves into the panel', focusInPanel, true);

await page.evaluate(() => {
  window.__settingsOutros = { panel: 0, scrim: 0 };
  document
    .querySelector('.settings-panel')
    ?.addEventListener('outrostart', () => (window.__settingsOutros.panel += 1));
  document
    .querySelector('.settings-scrim')
    ?.addEventListener('outrostart', () => (window.__settingsOutros.scrim += 1));
});
await closePanel();
check('Escape closes the panel', true, true);
check(
  'panel animates out before it is removed',
  await page.evaluate(() => window.__settingsOutros.panel),
  1
);
check(
  'scrim fades out with the panel',
  await page.evaluate(() => window.__settingsOutros.scrim),
  1
);
const focusBack = await page.evaluate(
  () => !!document.activeElement?.closest?.('.cm-editor')
);
check('focus returns to the editor', focusBack, true);

// The Mod+, shortcut (Ctrl on Linux, Meta on macOS) mirrors the native menu.
await page.keyboard.press('Control+,');
await page.waitForSelector('.settings-panel', { timeout: 5000 });
check('Mod+, opens the panel', true, true);
await page.mouse.click(60, 760);
await page.waitForSelector('.settings-panel', { state: 'detached', timeout: 5000 });
check('clicking the scrim closes the panel', true, true);

/* ---- 2. Body font applies and survives a reload ---- */
await openPanel();
await page.selectOption('#settings-body-font', 'Georgia, serif');
await page.waitForTimeout(200);
check('body font selects the Georgia stack', /Georgia/.test((await fontOf('.cm-content')) ?? ''), true);
await closePanel();

await page.reload({ waitUntil: 'networkidle' });
await waitForEditor();
check(
  'body font is persisted across reload',
  /Georgia/.test((await fontOf('.cm-content')) ?? ''),
  true
);

/* ---- 3. Heading font is independent ---- */
await loadFixture();
await openPanel();
await page.selectOption('#settings-heading-font', AVENIR);
await page.waitForTimeout(200);
const bodyFamily = (await fontOf('.cm-content')) ?? '';
const headingFamily = (await fontOf('.ty-heading-1')) ?? '';
check('body keeps Georgia after a heading change', /Georgia/.test(bodyFamily), true);
check('heading uses Avenir Next', /Avenir Next/.test(headingFamily), true);
check('heading family differs from body', bodyFamily !== headingFamily, true);

// A free-text family with a space must come back quoted.
await page.fill('#settings-body-custom', 'Iowan Old Style');
await page.waitForTimeout(200);
check(
  'custom family is quoted in the applied stack',
  /"Iowan Old Style"/.test((await fontOf('.cm-content')) ?? ''),
  true
);

/* ---- 4. Code font applies to inline and fenced code ---- */
await page.selectOption('#settings-code-font', MENLO);
await page.waitForTimeout(200);
check('inline code uses Menlo', /Menlo/.test((await fontOf('.ty-code')) ?? ''), true);
check('fenced code uses Menlo', /Menlo/.test((await fontOf('.ty-codeblock')) ?? ''), true);

/* ---- 5. Theme: explicit dark/light, then system ---- */
await page.emulateMedia({ colorScheme: 'dark' });
await page.click('#settings-theme-dark');
await page.waitForTimeout(150);
let theme = await themeState();
check('Dark sets data-theme', theme.attr, 'dark');
check('Dark paints the dark background', theme.bg, DARK_BG);
check('Dark sets color-scheme', theme.scheme, 'dark');

await page.emulateMedia({ colorScheme: 'dark' });
await page.click('#settings-theme-light');
await page.waitForTimeout(150);
theme = await themeState();
check('Light wins over a dark media query', theme.attr, 'light');
check('Light paints the light background', theme.bg, LIGHT_BG);
check('Light sets color-scheme', theme.scheme, 'light');

await page.click('#settings-theme-system');
await page.waitForTimeout(150);
theme = await themeState();
check('System removes data-theme', theme.attr, null);
check('System follows the dark media query', theme.bg, DARK_BG);

await page.emulateMedia({ colorScheme: 'light' });
await page.waitForTimeout(150);
theme = await themeState();
check('System follows a light media query', theme.bg, LIGHT_BG);

/* ---- 6. Zoom controls change the editor size and persist ---- */
const zoomBefore = await fontSize('.cm-editor');
await page.click('#settings-zoom-in');
await page.waitForTimeout(150);
const zoomAfter = await fontSize('.cm-editor');
const readout = await page.textContent('#settings-zoom-value');
check('zoom + grows the editor font', zoomAfter > zoomBefore, true);
check('zoom readout shows 110%', readout?.trim(), '110%');
await closePanel();

await page.reload({ waitUntil: 'networkidle' });
await waitForEditor();
check('zoom is persisted across reload', await fontSize('.cm-editor'), zoomAfter);

/* ---- 8. Text width: applied, centred, responsive, persisted, reset ---- */
const metrics = () =>
  page.evaluate(() => {
    const column = document.querySelector('.editor-column');
    const wrap = document.querySelector('.editor-wrap');
    if (!column || !wrap) return null;
    const rect = column.getBoundingClientRect();
    return {
      width: rect.width,
      left: rect.left,
      right: window.innerWidth - rect.right,
      pageOverflow:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      wrapOverflow: wrap.scrollWidth - wrap.clientWidth
    };
  });

const measureVar = () =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--editor-measure').trim()
  );

await openPanel();
await page.fill('#settings-measure-value', '900');
await page.press('#settings-measure-value', 'Tab');
await page.waitForTimeout(200);
check(
  'text width readout shows 900',
  (await page.inputValue('#settings-measure-value')).trim(),
  '900'
);
check('text width sets --editor-measure', await measureVar(), '900px');
await closePanel();

let m = await metrics();
check('900px measure sets the column width', Math.abs(m.width - 900) <= 1, true);
check('900px measure leaves equal side gaps', Math.abs(m.left - m.right) <= 1, true);
check('900px measure leaves 100px per side in a 1100px window', Math.abs(m.left - 100) <= 1, true);

await page.reload({ waitUntil: 'networkidle' });
await waitForEditor();
m = await metrics();
check('text width is persisted across reload', Math.abs(m.width - 900) <= 1, true);

await page.setViewportSize({ width: 500, height: 900 });
await page.waitForTimeout(250);
m = await metrics();
check(
  'narrow window clamps the column to 500 - 32',
  Math.abs(m.width - (500 - 32)) <= 1,
  true
);
check('narrow window keeps equal side gaps', Math.abs(m.left - m.right) <= 1, true);
check('narrow window adds no horizontal page scrollbar', m.pageOverflow <= 0, true);
check('narrow window adds no scroll inside the editor wrap', m.wrapOverflow <= 0, true);

await page.setViewportSize({ width: 1100, height: 900 });
await page.waitForTimeout(200);
await openPanel();
await page.click('#settings-measure-reset');
await page.waitForTimeout(200);
check(
  'Reset returns the text width readout to 720',
  (await page.inputValue('#settings-measure-value')).trim(),
  '720'
);
check('Reset returns --editor-measure to 720px', await measureVar(), '720px');
await closePanel();
m = await metrics();
check('Reset restores the 720px column', Math.abs(m.width - 720) <= 1, true);

/* ---- 9. Reduced motion: the panel appears with no animation at all ---- */
await page.emulateMedia({ reducedMotion: 'reduce' });
const reducedPanel = await samplePanelOpen();
check(
  'reduced motion shows the panel fully opaque from the first frame',
  reducedPanel.length > 0 && reducedPanel.every((sample) => sample.opacity === 1),
  true
);
const reducedPanelDurations = await page.evaluate(() => {
  const panel = document.querySelector('.settings-panel');
  return panel
    .getAnimations()
    .map((animation) => animation.effect.getComputedTiming().duration);
});
check(
  'reduced motion leaves no non-zero panel animation',
  reducedPanelDurations.every((duration) => duration === 0),
  true
);
await page.keyboard.press('Escape');
await page.waitForSelector('.settings-panel', { state: 'detached', timeout: 5000 });
await page.emulateMedia({ reducedMotion: 'no-preference' });

/* ---- 10. No errors ---- */
check('no page or console errors', errors.length, 0);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

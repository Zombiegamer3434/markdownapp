// Headless regression check for the editor.
// Run: npm run dev  (in another shell)  then: node scripts/verify-cursor.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

async function inspect(colorScheme) {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, colorScheme });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('.cm-content', { timeout: 15000 });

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
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(200);

  // Move up and sample the animated position every frame.
  const samples = await page.evaluate(async () => {
    const read = () =>
      document.querySelector('.cm-smooth-cursor-layer .cm-cursor')?.style.transform ?? '';
    const out = [];
    const start = performance.now();
    document.querySelector('.cm-content')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })
    );
    while (performance.now() - start < 250) {
      out.push(read());
      await new Promise((r) => requestAnimationFrame(r));
    }
    return [...new Set(out)];
  });

  await page.close();
  return { colorScheme, ...state, animatedPositions: samples.length, errors };
}

const light = await inspect('light');
const dark = await inspect('dark');
console.log(JSON.stringify({ light, dark }, null, 2));

const transparent = (bg) => bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent';
const common = (r) =>
  r.smoothActive &&
  r.cmCursorHidden &&
  r.caretCount >= 1 &&
  r.caretWidth === '2px' &&
  r.caretRadius === '0px' &&
  transparent(r.activeLineBg) &&
  r.animatedPositions >= 3 &&
  r.errors.length === 0;

const pass = common(light) && common(dark) && dark.caretColor === 'rgb(255, 255, 255)';
if (!pass) {
  console.log('light errors:', light.errors);
  console.log('dark errors:', dark.errors);
}
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
await browser.close();
process.exit(pass ? 0 : 1);

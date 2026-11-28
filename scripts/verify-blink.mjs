// Headless regression check for smooth caret blinking.
// Run: npm run dev  (in another shell)  then: node scripts/verify-blink.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const SAMPLE_MS = 2200;
const SAMPLE_EVERY_MS = 100;

const browser = await chromium.launch();

async function inspect() {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForSelector('.cm-smooth-cursor-layer .cm-cursor', { timeout: 15000 });

  // Focus and type a character: this resets the post-move solid pause, so the
  // blink cycle restarts at a known point (pause first, then blinking).
  await page.click('.cm-content');
  await page.keyboard.type('x');

  const result = await page.evaluate(
    async ({ sampleMs, everyMs }) => {
      const layer = document.querySelector('.cm-smooth-cursor-layer');
      const caret = layer?.querySelector('.cm-cursor');
      if (!caret) return { error: 'caret not found' };

      const samples = [];
      const start = performance.now();
      while (performance.now() - start < sampleMs) {
        samples.push(parseFloat(getComputedStyle(caret).opacity));
        await new Promise((r) => setTimeout(r, everyMs));
      }
      return {
        blinkMode: layer?.getAttribute('data-blink') ?? null,
        samples,
        maxOpacity: Math.max(...samples),
        minOpacity: Math.min(...samples),
        caretWidth: getComputedStyle(caret).width,
        caretRadius: getComputedStyle(caret).borderRadius,
        caretDisplay: getComputedStyle(caret).display,
      };
    },
    { sampleMs: SAMPLE_MS, everyMs: SAMPLE_EVERY_MS }
  );

  await page.close();
  return { ...result, errors };
}

const r = await inspect();
console.log(JSON.stringify({ ...r, samples: undefined }, null, 2));

const pass =
  !r.error &&
  r.blinkMode === 'smooth' &&
  r.caretWidth === '2px' &&
  r.caretRadius === '0px' &&
  r.caretDisplay === 'block' &&
  r.maxOpacity > 0.9 &&
  r.minOpacity < 0.1 &&
  r.errors.length === 0;

if (!pass) {
  if (r.error) console.log('error:', r.error);
  console.log('samples:', r.samples?.map((n) => n.toFixed(2)).join(' '));
  console.log('errors:', r.errors);
}
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
await browser.close();
process.exit(pass ? 0 : 1);

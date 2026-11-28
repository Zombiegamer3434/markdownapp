// Headless regression check for inline preview rendering that is easy to break:
// link labels (the URL must never leak), quote markers, and images.
// Run: npm run dev  (in another shell)  then: node scripts/verify-inline.mjs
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

// Load through the tab test API: typing would let markdown's
// insertNewlineContinueMarkup rewrite the document (it continues `- ` items).
const content = [
  'A [label](https://example.com/page) and a [second](https://b.test).',
  '',
  '> quoted line',
  '',
  '![alt text](./missing.png)',
  '',
  'tail'
].join('\n');

await page.evaluate(async (c) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('inline.md', c);
}, content);
await page.waitForTimeout(400);

// Park the caret on the final line so every line above is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const lines = await page.evaluate(() =>
  [...document.querySelectorAll('.cm-line')].map((l) => ({
    cls: l.className.replace('cm-line', '').trim(),
    text: l.textContent
  }))
);

const linkLine = lines.find((l) => l.text.includes('label'));
check(
  'link keeps its label and hides the URL',
  linkLine?.text,
  'A label and a second.'
);
if (linkLine?.text.includes('https://')) {
  failures.push('link URL leaked into the preview');
}

const quotes = lines.filter((l) => l.cls.includes('ty-quote'));
check('quote line is styled', quotes.length, 1);
check('quote marker is hidden in preview', quotes[0]?.text, 'quoted line');

const hasImageWidget = await page.evaluate(
  () => document.querySelectorAll('.ty-image').length >= 1
);
check('image renders as a widget, not raw markdown', hasImageWidget, true);
if (!hasImageWidget) {
  failures.push(
    `image line DOM: ${JSON.stringify(lines.map((l) => l.text))}`
  );
}

// The caret's own line must stay raw so the marker is editable. Click the
// quote row directly rather than counting ArrowUp presses.
const quoteRect = await page.evaluate(() => {
  const line = document.querySelector('.cm-line.ty-quote');
  if (!line) return null;
  const r = line.getBoundingClientRect();
  return { x: r.left + r.width - 60, y: r.top + r.height / 2 };
});
if (!quoteRect) {
  failures.push('no quote row found to click');
} else {
  await page.mouse.click(quoteRect.x, quoteRect.y);
  await page.waitForTimeout(250);
}
const active = await page.evaluate(() => {
  const line = document.querySelector('.cm-line.cm-activeLine');
  return line ? line.textContent : null;
});
check('quote marker returns on the caret line', active, '> quoted line');

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

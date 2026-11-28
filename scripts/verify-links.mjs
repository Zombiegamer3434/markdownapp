// Headless regression check for Cmd/Ctrl+click on rendered link labels.
// Run: npm run dev  (in another shell)  then: node scripts/verify-links.mjs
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

// Record `window.open` calls instead of actually opening tabs.
await page.addInitScript(() => {
  window.__openCalls = [];
  window.open = (...args) => {
    window.__openCalls.push(args[0]);
    return null;
  };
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

const content = 'A [label](https://example.com/page) here.\n\n\ntail';
await page.evaluate(async (c) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('links.md', c);
}, content);
await page.waitForTimeout(400);

// Park the caret on the final line so the link line is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const label = await page.evaluate(() => {
  const el = document.querySelector('.ty-link');
  if (!el) return null;
  const line = el.closest('.cm-line');
  return {
    text: el.textContent,
    lineText: line ? line.textContent : null,
    rect: (() => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()
  };
});

check('link label is marked with .ty-link', label?.text, 'label');
if (!label) {
  failures.push('no .ty-link element in the preview');
} else {
  check('link URL stays hidden', label.lineText, 'A label here.');
}

if (label) {
  // Cmd/Ctrl+click must open the URL without moving the caret.
  await page.keyboard.down('Control');
  await page.mouse.click(label.rect.x, label.rect.y);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);

  const afterModifier = await page.evaluate(() => ({
    calls: window.__openCalls ?? [],
    activeLine: document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null
  }));
  check('modifier-click calls window.open once', afterModifier.calls.length, 1);
  check('modifier-click opens the link URL', afterModifier.calls[0], 'https://example.com/page');
  check('modifier-click keeps the caret off the link line', afterModifier.activeLine, 'tail');

  // A plain click must place the caret and not open anything.
  await page.mouse.click(label.rect.x, label.rect.y);
  await page.waitForTimeout(300);
  const afterPlain = await page.evaluate(() => ({
    calls: window.__openCalls ?? [],
    activeLine: document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null
  }));
  check('plain click does not open the URL', afterPlain.calls.length, 1);
  check(
    'plain click places the caret on the raw link line',
    afterPlain.activeLine,
    'A [label](https://example.com/page) here.'
  );
}

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

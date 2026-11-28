// Headless regression check for markdown formatting shortcuts.
// Run: npm run dev  (in another shell)  then: node scripts/verify-format.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

const errors = [];
const failures = [];

const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.click('.cm-content');
await page.waitForTimeout(100);

/** The caret's line is rendered raw by live preview, so this is the real doc text. */
function readDoc() {
  return page.evaluate(() =>
    [...document.querySelectorAll('.cm-content .cm-line')]
      .map((line) => line.textContent ?? '')
      .join('\n')
  );
}

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/** Replace the document; pass several strings to produce multiple lines. */
async function setDoc(...lines) {
  await page.click('.cm-content');
  await page.keyboard.press('Control+a');
  if (lines.length === 0) {
    await page.keyboard.press('Backspace');
  } else {
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) await page.keyboard.press('Enter');
      await page.keyboard.type(lines[i]);
    }
  }
  await page.waitForTimeout(50);
}

async function selectAll() {
  await page.keyboard.press('Control+a');
  await page.waitForTimeout(20);
}

for (const [name, key, wrapped] of [
  ['bold', 'Control+b', '**word**'],
  ['italic', 'Control+i', '*word*'],
  ['inline code', 'Control+e', '`word`'],
  ['strikethrough', 'Control+Shift+X', '~~word~~']
]) {
  await setDoc('word');
  await selectAll();
  await page.keyboard.press(key);
  check(`${name} wraps`, await readDoc(), wrapped);

  await page.keyboard.press(key);
  check(`${name} unwraps`, await readDoc(), 'word');
}

// Mod-k on a normal selection: `[word]()` with the caret inside the parens.
await setDoc('word');
await selectAll();
await page.keyboard.press('Control+k');
check('link wraps selection', await readDoc(), '[word]()');
await page.keyboard.type('https://example.com');
check('link caret is inside parens', await readDoc(), '[word](https://example.com)');

// Mod-k on a URL selection: the URL becomes the target, placeholder becomes text.
await setDoc('https://example.com');
await selectAll();
await page.keyboard.press('Control+k');
check('link uses URL selection as target', await readDoc(), '[text](https://example.com)');
await page.keyboard.type('docs');
check('link placeholder is selected', await readDoc(), '[docs](https://example.com)');

// Empty selection inserts a pair and keeps the caret between the markers.
await setDoc();
await page.keyboard.press('Control+b');
check('empty selection inserts pair', await readDoc(), '****');
await page.keyboard.type('x');
check('empty pair caret is between markers', await readDoc(), '**x**');

// Multi-line selections get one outer pair, not per-line markers.
await setDoc('one', 'two');
await selectAll();
await page.keyboard.press('Control+b');
check('multi-line selection wraps whole range', await readDoc(), '**one\ntwo**');
await page.keyboard.press('Control+b');
check('multi-line selection unwraps', await readDoc(), 'one\ntwo');

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

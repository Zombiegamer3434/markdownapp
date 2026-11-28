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
// Poll for focus instead of sleeping: under parallel load the click's focus
// can land after the next keyboard command otherwise.
await page.waitForFunction(
  () => {
    const content = document.querySelector('.cm-content');
    return !!content && content.contains(document.activeElement) && !!window.getSelection()?.rangeCount;
  },
  null,
  { timeout: 5000 }
);

/** The caret's line is rendered raw by live preview, so this is the real doc text. */
function readDoc() {
  return page.evaluate(() =>
    [...document.querySelectorAll('.cm-content .cm-line')]
      .map((line) => line.textContent ?? '')
      .join('\n')
  );
}

/**
 * Wait until the rendered document equals `expected` (or give up and let the
 * following `check` report the mismatch). Fixed sleeps made this suite flake
 * when the keyboard/render loop was starved by other Playwright workers.
 */
async function waitForDoc(expected) {
  try {
    await page.waitForFunction(
      (text) => {
        const actual = [...document.querySelectorAll('.cm-content .cm-line')]
          .map((line) => line.textContent ?? '')
          .join('\n');
        return actual === text;
      },
      expected,
      { timeout: 3000 }
    );
  } catch {
    // Fall through: the assertion below prints both values.
  }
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
  await waitForDoc(lines.join('\n'));
}

async function selectAll() {
  await page.keyboard.press('Control+a');
  // A non-collapsed native selection means CodeMirror has applied Mod-a; the
  // old fixed sleep raced the next keypress on a loaded machine.
  await page.waitForFunction(
    () => {
      const selection = window.getSelection();
      return !!selection && selection.rangeCount > 0 && !selection.isCollapsed;
    },
    null,
    { timeout: 3000 }
  );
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
  await waitForDoc(wrapped);
  check(`${name} wraps`, await readDoc(), wrapped);

  await page.keyboard.press(key);
  await waitForDoc('word');
  check(`${name} unwraps`, await readDoc(), 'word');
}

// Mod-k on a normal selection: `[word]()` with the caret inside the parens.
await setDoc('word');
await selectAll();
await page.keyboard.press('Control+k');
await waitForDoc('[word]()');
check('link wraps selection', await readDoc(), '[word]()');
await page.keyboard.type('https://example.com');
await waitForDoc('[word](https://example.com)');
check('link caret is inside parens', await readDoc(), '[word](https://example.com)');

// Mod-k on a URL selection: the URL becomes the target, placeholder becomes text.
await setDoc('https://example.com');
await selectAll();
await page.keyboard.press('Control+k');
await waitForDoc('[text](https://example.com)');
check('link uses URL selection as target', await readDoc(), '[text](https://example.com)');
await page.keyboard.type('docs');
await waitForDoc('[docs](https://example.com)');
check('link placeholder is selected', await readDoc(), '[docs](https://example.com)');

// Empty selection inserts a pair and keeps the caret between the markers.
await setDoc();
await page.keyboard.press('Control+b');
await waitForDoc('****');
check('empty selection inserts pair', await readDoc(), '****');
await page.keyboard.type('x');
await waitForDoc('**x**');
check('empty pair caret is between markers', await readDoc(), '**x**');

// Multi-line selections get one outer pair, not per-line markers.
await setDoc('one', 'two');
await selectAll();
await page.keyboard.press('Control+b');
await waitForDoc('**one\ntwo**');
check('multi-line selection wraps whole range', await readDoc(), '**one\ntwo**');
await page.keyboard.press('Control+b');
await waitForDoc('one\ntwo');
check('multi-line selection unwraps', await readDoc(), 'one\ntwo');

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

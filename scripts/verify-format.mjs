// Headless regression check for markdown formatting shortcuts.
// Run: npm run dev  (in another shell)  then: node scripts/verify-format.mjs
import { finish, MOD, start } from './lib/harness.mjs';

const { browser, page, errors, failures, check } = await start();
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

/** The document lives in the store; the viewport may not render every line. */
function readDoc() {
  return page.evaluate(() => window.__whisperTabs.editorText());
}

/**
 * Wait until the document equals `expected` (or give up and let the following
 * `check` report the mismatch). Fixed sleeps made this suite flake when the
 * keyboard/render loop was starved by other Playwright workers.
 */
async function waitForDoc(expected) {
  try {
    await page.waitForFunction(
      (text) => window.__whisperTabs.editorText() === text,
      expected,
      { timeout: 3000 }
    );
  } catch {
    // Fall through: the assertion below prints both values.
  }
}

/** Replace the document; pass several strings to produce multiple lines. */
async function setDoc(...lines) {
  await page.click('.cm-content');
  await page.keyboard.press(`${MOD}+a`);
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
  await page.keyboard.press(`${MOD}+a`);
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
  ['bold', `${MOD}+b`, '**word**'],
  ['italic', `${MOD}+i`, '*word*'],
  ['inline code', `${MOD}+e`, '`word`'],
  ['strikethrough', `${MOD}+Shift+X`, '~~word~~']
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
await page.keyboard.press(`${MOD}+k`);
await waitForDoc('[word]()');
check('link wraps selection', await readDoc(), '[word]()');
await page.keyboard.type('https://example.com');
await waitForDoc('[word](https://example.com)');
check('link caret is inside parens', await readDoc(), '[word](https://example.com)');

// Mod-k on a URL selection: the URL becomes the target, placeholder becomes text.
await setDoc('https://example.com');
await selectAll();
await page.keyboard.press(`${MOD}+k`);
await waitForDoc('[text](https://example.com)');
check('link uses URL selection as target', await readDoc(), '[text](https://example.com)');
await page.keyboard.type('docs');
await waitForDoc('[docs](https://example.com)');
check('link placeholder is selected', await readDoc(), '[docs](https://example.com)');

// Empty selection inserts a pair and keeps the caret between the markers.
await setDoc();
await page.keyboard.press(`${MOD}+b`);
await waitForDoc('****');
check('empty selection inserts pair', await readDoc(), '****');
await page.keyboard.type('x');
await waitForDoc('**x**');
check('empty pair caret is between markers', await readDoc(), '**x**');

// Multi-line selections get one outer pair, not per-line markers.
await setDoc('one', 'two');
await selectAll();
await page.keyboard.press(`${MOD}+b`);
await waitForDoc('**one\ntwo**');
check('multi-line selection wraps whole range', await readDoc(), '**one\ntwo**');
await page.keyboard.press(`${MOD}+b`);
await waitForDoc('one\ntwo');
check('multi-line selection unwraps', await readDoc(), 'one\ntwo');

await page.close();
await browser.close();

process.exit(finish({ errors, failures }));

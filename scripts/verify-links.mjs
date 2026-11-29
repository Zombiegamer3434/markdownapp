// Headless regression check for clicking rendered link labels.
// Run: npm run dev  (in another shell)  then: node scripts/verify-links.mjs
import {
  finish,
  focusEnd,
  IS_MAC,
  loadDoc,
  MOD,
  scrollToLine,
  start
} from './lib/harness.mjs';

const { browser, page, errors, failures, check, url } = await start({ goto: false });

// Record `window.open` calls instead of actually opening tabs. Init scripts
// must be installed before navigation, so the harness skipped `goto` above.
await page.addInitScript(() => {
  window.__openCalls = [];
  window.open = (...args) => {
    window.__openCalls.push(args[0]);
    return null;
  };
});

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });

const MAIN_LINE = 'A [label](https://example.com/page) here.';
const TITLE_LINE = 'Titled [titled](https://titled.test/page "A title") link.';
const ANGLE_LINE = 'Angle [angle](<https://angle.test/a b>) link.';
const MAIL_LINE = 'Mail [mail](mailto:hi@example.test) link.';
const BAD_LINE = 'Unsafe [bad](javascript:alert(1)) link.';
const REL_LINE = 'Relative [rel](./notes.md) link.';

const content = [
  MAIN_LINE,
  '',
  TITLE_LINE,
  '',
  ANGLE_LINE,
  '',
  MAIL_LINE,
  '',
  BAD_LINE,
  '',
  REL_LINE,
  '',
  '',
  'tail'
].join('\n');
await loadDoc(page, 'links.md', content);

// Park the caret on the final line so every link line is preview state. The
// helper waits for the caret, so a missed shortcut cannot masquerade as a
// viewport problem later.
await focusEnd(page);

/**
 * Scroll a link line into view and read its rendered label. The editor only
 * renders the visible window, so every probe scrolls first instead of relying
 * on the fixture fitting in the viewport.
 */
async function readLabel(sourceLine, label) {
  await scrollToLine(page, sourceLine, { exact: true });
  return page.evaluate((text) => {
    const el = [...document.querySelectorAll('.ty-link')].find(
      (node) => node.textContent === text
    );
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      text: el.textContent,
      lineText: el.closest('.cm-line')?.textContent ?? null,
      rect: { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    };
  }, label);
}

const main = await readLabel(MAIN_LINE, 'label');
const titled = await readLabel(TITLE_LINE, 'titled');
const angle = await readLabel(ANGLE_LINE, 'angle');
const mail = await readLabel(MAIL_LINE, 'mail');
const bad = await readLabel(BAD_LINE, 'bad');
const rel = await readLabel(REL_LINE, 'rel');

check('link label is marked with .ty-link', main?.text, 'label');
if (!main) {
  failures.push('no .ty-link element in the preview');
} else {
  check('link URL stays hidden', main.lineText, 'A label here.');
  check('titled link hides its URL and title', titled?.lineText, 'Titled titled link.');
  check('angle-bracket link hides its URL', angle?.lineText, 'Angle angle link.');
  check('mailto link is rendered as a label', mail?.lineText, 'Mail mail link.');
  check('unsafe link is rendered as a label', bad?.lineText, 'Unsafe bad link.');
  check('relative link is rendered as a label', rel?.lineText, 'Relative rel link.');
}

/** Current open calls + which line holds the caret + whether the label survived. */
async function snapshot(renderedLine) {
  return page.evaluate((text) => ({
    calls: window.__openCalls ?? [],
    activeLine: document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null,
    clickedLineHasLink: text
      ? [...document.querySelectorAll('.cm-line')].some(
          (line) =>
            (line.textContent ?? '') === text && line.querySelector('.ty-link')
        )
      : null
  }), renderedLine ?? null);
}

/** Scroll the line into view, click the label's centre, return the snapshot. */
async function clickLabel(sourceLine, label, modifiers = [], renderedLine) {
  const target = await readLabel(sourceLine, label);
  if (!target) return null;
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(target.rect.x, target.rect.y);
  for (const key of [...modifiers].reverse()) await page.keyboard.up(key);
  await page.waitForTimeout(300);
  return { target, snapshot: await snapshot(renderedLine) };
}

if (main && titled && angle && mail && bad && rel) {
  // A plain left click must open the URL, exactly once, and leave the caret put.
  const plain = await clickLabel(MAIN_LINE, 'label', [], 'A label here.');
  check('plain click opens exactly once', plain?.snapshot.calls.length, 1);
  check('plain click opens the link URL', plain?.snapshot.calls[0], 'https://example.com/page');
  check('plain click keeps the caret off the link line', plain?.snapshot.activeLine, 'tail');
  check('plain click keeps the link rendered', plain?.snapshot.clickedLineHasLink, true);

  // The platform command modifier keeps working.
  const modified = await clickLabel(MAIN_LINE, 'label', [MOD]);
  check(`${MOD}+click opens exactly once`, modified?.snapshot.calls.length, 2);
  check(
    `${MOD}+click opens the link URL`,
    modified?.snapshot.calls[1],
    'https://example.com/page'
  );
  check(
    `${MOD}+click keeps the caret off the link line`,
    modified?.snapshot.activeLine,
    'tail'
  );

  // The other accelerator is covered on every platform where it is a primary
  // click. On macOS Ctrl+left-click is the system secondary click, so it cannot
  // be exercised as a left click here.
  if (!IS_MAC) {
    const cmd = await clickLabel(MAIN_LINE, 'label', ['Meta']);
    check('cmd-click opens exactly once', cmd?.snapshot.calls.length, 3);
    check('cmd-click opens the link URL', cmd?.snapshot.calls[2], 'https://example.com/page');
    check('cmd-click keeps the caret off the link line', cmd?.snapshot.activeLine, 'tail');
  }

  // Alt/Option+click is not claimed: no URL, caret lands on the raw line.
  const alt = await clickLabel(MAIN_LINE, 'label', ['Alt']);
  const callsAfterAlt = alt?.snapshot.calls.length ?? 0;
  check('alt-click does not open the URL', callsAfterAlt, IS_MAC ? 2 : 3);
  check('alt-click places the caret on the raw link line', alt?.snapshot.activeLine, MAIN_LINE);

  // Restore the caret to the tail so the previews below are all rendered and
  // the "does not move the caret" assertions start from a known line.
  await focusEnd(page);

  // A destination with a title must open only the URL, never the title.
  const titledClick = await clickLabel(TITLE_LINE, 'titled');
  const titledBase = callsAfterAlt;
  check('titled link opens exactly once', titledClick?.snapshot.calls.length, titledBase + 1);
  check(
    'titled link opens only the destination',
    titledClick?.snapshot.calls[titledBase],
    'https://titled.test/page'
  );
  check('titled link keeps the caret off the link line', titledClick?.snapshot.activeLine, 'tail');

  const titledMod = await clickLabel(TITLE_LINE, 'titled', [MOD]);
  check(
    `${MOD}+click on a titled link opens exactly once`,
    titledMod?.snapshot.calls.length,
    titledBase + 2
  );
  check(
    `${MOD}+click on a titled link opens only the destination`,
    titledMod?.snapshot.calls[titledBase + 1],
    'https://titled.test/page'
  );

  // An angle-bracketed destination may contain spaces.
  const angleClick = await clickLabel(ANGLE_LINE, 'angle');
  check('angle-bracket link opens exactly once', angleClick?.snapshot.calls.length, titledBase + 3);
  check('angle-bracket link opens the unwrapped URL', angleClick?.snapshot.calls[titledBase + 2], 'https://angle.test/a b');
  check('angle-bracket link keeps the caret off the link line', angleClick?.snapshot.activeLine, 'tail');

  // mailto: is in the opener scope (src-tauri/capabilities/default.json).
  const mailClick = await clickLabel(MAIL_LINE, 'mail');
  check('mailto link opens exactly once', mailClick?.snapshot.calls.length, titledBase + 4);
  check('mailto link opens the mailto URL', mailClick?.snapshot.calls[titledBase + 3], 'mailto:hi@example.test');
  check('mailto link keeps the caret off the link line', mailClick?.snapshot.activeLine, 'tail');

  // Unsafe destinations never reach window.open.
  const badClick = await clickLabel(BAD_LINE, 'bad');
  check('javascript: link does not open', badClick?.snapshot.calls.length, titledBase + 4);

  const relClick = await clickLabel(REL_LINE, 'rel');
  check('relative link does not open', relClick?.snapshot.calls.length, titledBase + 4);
}

await page.close();
await browser.close();

process.exit(finish({ errors, failures }));

// Headless regression check for clicking rendered link labels.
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
await page.evaluate(async (c) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('links.md', c);
}, content);
await page.waitForTimeout(400);

// Park the caret on the final line so every link line is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const labels = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ty-link')) {
    const line = el.closest('.cm-line');
    const r = el.getBoundingClientRect();
    out.push({
      text: el.textContent,
      lineText: line ? line.textContent : null,
      rect: { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    });
  }
  return out;
});

const main = labels.find((l) => l.text === 'label');
const titled = labels.find((l) => l.text === 'titled');
const angle = labels.find((l) => l.text === 'angle');
const mail = labels.find((l) => l.text === 'mail');
const bad = labels.find((l) => l.text === 'bad');
const rel = labels.find((l) => l.text === 'rel');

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

/** Current open calls + which line holds the caret. */
async function snapshot() {
  return page.evaluate(() => ({
    calls: window.__openCalls ?? [],
    activeLine: document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null,
    links: document.querySelectorAll('.ty-link').length
  }));
}

if (main && titled && angle && mail && bad && rel) {
  // A plain left click must open the URL, exactly once, and leave the caret put.
  await page.mouse.click(main.rect.x, main.rect.y);
  await page.waitForTimeout(300);
  const afterPlain = await snapshot();
  check('plain click opens exactly once', afterPlain.calls.length, 1);
  check('plain click opens the link URL', afterPlain.calls[0], 'https://example.com/page');
  check('plain click keeps the caret off the link line', afterPlain.activeLine, 'tail');
  check('plain click keeps the link rendered', afterPlain.links, 6);

  // Ctrl+click keeps working.
  await page.keyboard.down('Control');
  await page.mouse.click(main.rect.x, main.rect.y);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  const afterCtrl = await snapshot();
  check('ctrl-click opens exactly once', afterCtrl.calls.length, 2);
  check('ctrl-click opens the link URL', afterCtrl.calls[1], 'https://example.com/page');
  check('ctrl-click keeps the caret off the link line', afterCtrl.activeLine, 'tail');

  // Cmd+click keeps working.
  await page.keyboard.down('Meta');
  await page.mouse.click(main.rect.x, main.rect.y);
  await page.keyboard.up('Meta');
  await page.waitForTimeout(300);
  const afterCmd = await snapshot();
  check('cmd-click opens exactly once', afterCmd.calls.length, 3);
  check('cmd-click opens the link URL', afterCmd.calls[2], 'https://example.com/page');
  check('cmd-click keeps the caret off the link line', afterCmd.activeLine, 'tail');

  // Alt/Option+click is not claimed: no URL, caret lands on the raw line.
  await page.keyboard.down('Alt');
  await page.mouse.click(main.rect.x, main.rect.y);
  await page.keyboard.up('Alt');
  await page.waitForTimeout(300);
  const afterAlt = await snapshot();
  check('alt-click does not open the URL', afterAlt.calls.length, 3);
  check('alt-click places the caret on the raw link line', afterAlt.activeLine, MAIN_LINE);

  // Restore the caret to the tail so the previews below are all rendered and
  // the "does not move the caret" assertions start from a known line.
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(300);

  // A destination with a title must open only the URL, never the title.
  await page.mouse.click(titled.rect.x, titled.rect.y);
  await page.waitForTimeout(300);
  const afterTitled = await snapshot();
  check('titled link opens exactly once', afterTitled.calls.length, 4);
  check(
    'titled link opens only the destination',
    afterTitled.calls[3],
    'https://titled.test/page'
  );
  check('titled link keeps the caret off the link line', afterTitled.activeLine, 'tail');

  await page.keyboard.down('Control');
  await page.mouse.click(titled.rect.x, titled.rect.y);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  const afterTitledCtrl = await snapshot();
  check('ctrl-click on a titled link opens exactly once', afterTitledCtrl.calls.length, 5);
  check(
    'ctrl-click on a titled link opens only the destination',
    afterTitledCtrl.calls[4],
    'https://titled.test/page'
  );

  // An angle-bracketed destination may contain spaces.
  await page.mouse.click(angle.rect.x, angle.rect.y);
  await page.waitForTimeout(300);
  const afterAngle = await snapshot();
  check('angle-bracket link opens exactly once', afterAngle.calls.length, 6);
  check('angle-bracket link opens the unwrapped URL', afterAngle.calls[5], 'https://angle.test/a b');
  check('angle-bracket link keeps the caret off the link line', afterAngle.activeLine, 'tail');

  // mailto: is in the opener scope (src-tauri/capabilities/default.json).
  await page.mouse.click(mail.rect.x, mail.rect.y);
  await page.waitForTimeout(300);
  const afterMail = await snapshot();
  check('mailto link opens exactly once', afterMail.calls.length, 7);
  check('mailto link opens the mailto URL', afterMail.calls[6], 'mailto:hi@example.test');
  check('mailto link keeps the caret off the link line', afterMail.activeLine, 'tail');

  // Unsafe destinations never reach window.open.
  await page.mouse.click(bad.rect.x, bad.rect.y);
  await page.waitForTimeout(300);
  const afterBad = await snapshot();
  check('javascript: link does not open', afterBad.calls.length, 7);

  await page.mouse.click(rel.rect.x, rel.rect.y);
  await page.waitForTimeout(300);
  const afterRel = await snapshot();
  check('relative link does not open', afterRel.calls.length, 7);
}

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

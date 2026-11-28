// Headless regression check for the close guard and tab-switch serialisation.
//
// Covers the parts that can be exercised without a native close event:
// - which tabs count as "unsaveable" (dirty and untitled),
// - stable tab identity when a middle tab closes,
// - two un-awaited selectTab() calls leaving the editor coherent.
//
// Run: npm run dev  (in another shell)  then: node scripts/verify-close-guard.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

const errors = [];
const failures = [];
const dialogs = [];

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
page.on('dialog', async (dialog) => {
  dialogs.push(dialog.message());
  await dialog.accept();
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.waitForFunction(() => window.__whisperTabs !== undefined, null, { timeout: 15000 });

const api = (fn, arg) => page.evaluate(fn, arg);
const tabNames = () => page.locator('.tab .tab-name').allTextContents();
const activeName = () => page.locator('.tab.active .tab-name').textContent();
const editorText = () => api(() => window.__whisperTabs.editorText());

// Destructive prompts now go through `confirmDiscard`; a native dialog cannot be
// driven headlessly, so install the dev stub and record every message.
check('confirm override is exposed', await api(() => typeof window.__whisperTabs.setConfirm), 'function');
const installConfirmStub = (accept) =>
  api((result) => {
    window.__confirmCalls = [];
    window.__confirmResult = result;
    window.__whisperTabs.setConfirm((message) => {
      window.__confirmCalls.push(message);
      return window.__confirmResult;
    });
  }, accept);
const confirmCalls = () => api(() => window.__confirmCalls);
const setConfirmResult = (accept) =>
  api((result) => {
    window.__confirmResult = result;
  }, accept);
await installConfirmStub(true);

// 1. A pristine untitled tab must not block quitting.
check('fresh untitled tab is saveable', await api(() => window.__whisperTabs.hasUnsaveable()), false);

// 2. Typing into it makes it unsaveable, and the tab reflects the dirty state.
await page.click('.cm-content');
await page.keyboard.type('untitled edits ');
await page.waitForFunction(() => window.__whisperTabs.hasUnsaveable(), null, { timeout: 5000 });
check('typed untitled tab is unsaveable', await api(() => window.__whisperTabs.hasUnsaveable()), true);
check('dirty dot is visible', await page.locator('.tab.active .tab-dirty').count(), 1);

// 2b. Quit must prompt once there is work that cannot be autosaved, and a
// decline must keep both the document and its edits.
await setConfirmResult(false);
await api(() => window.__whisperTabs.quit());
check('quit prompts for unsaved work', (await confirmCalls()).length, 1);
check(
  'quit prompt mentions unsaved changes',
  (await confirmCalls())[0]?.includes('unsaved changes'),
  true
);
check('declining quit keeps the document', await api(() => window.__whisperTabs.state().docs.length), 1);
check('declining quit leaves the tab dirty', await api(() => window.__whisperTabs.hasUnsaveable()), true);

// 3. Closing the dirty tab uses the same prompt: decline keeps it, accept
// closes it. A pristine replacement tab is left behind.
await setConfirmResult(false);
await api(() => window.__whisperTabs.closeTab(0));
check('closing the dirty tab asked first', (await confirmCalls()).length, 2);
check('declined close keeps the tab', await api(() => window.__whisperTabs.state().docs.length), 1);
check(
  'declined close keeps the edits',
  await api(() => window.__whisperTabs.editorText().includes('untitled edits')),
  true
);

await setConfirmResult(true);
await api(() => window.__whisperTabs.closeTab(0));
await page.waitForFunction(
  () => window.__whisperTabs.state().docs.length === 1 && !window.__whisperTabs.hasUnsaveable(),
  null,
  { timeout: 5000 }
);
check('accepted close removes the tab', (await confirmCalls()).length, 3);
check('replacement untitled tab is saveable', await api(() => window.__whisperTabs.hasUnsaveable()), false);
check(
  'replacement tab starts empty',
  await api(() => window.__whisperTabs.state().docs[0].content),
  ''
);

await api(() =>
  window.__whisperTabs.openDoc(
    'saved.md',
    '# Saved\n\npath body',
    '/tmp/whisper-verify-close-guard.md'
  )
);
await page.waitForFunction(
  () => document.querySelector('.tab.active .tab-name')?.textContent === 'saved.md',
  null,
  { timeout: 5000 }
);
await page.click('.cm-content');
await page.keyboard.type('path edits ');
await page.waitForSelector('.tab.active .tab-dirty', { timeout: 5000 });
check(
  'dirty tab with a path is not unsaveable',
  await api(() => window.__whisperTabs.hasUnsaveable()),
  false
);

// 4. Two rapid, un-awaited switches must not interleave into a stale document.
for (const [name, body] of [
  ['a.md', '# A\n\nalpha body'],
  ['b.md', '# B\n\nbravo body'],
  ['c.md', '# C\n\ncharlie body']
]) {
  await api(([n, b]) => window.__whisperTabs.openDoc(n, b), [name, body]);
}
await page.waitForFunction(
  () => document.querySelector('.tab.active .tab-name')?.textContent === 'c.md',
  null,
  { timeout: 5000 }
);

const switchResult = await api(async () => {
  const api = window.__whisperTabs;
  const docs = api.state().docs;
  const indexOf = (name) => docs.findIndex((doc) => doc.name === name);
  const first = indexOf('a.md');
  const second = indexOf('c.md');
  // Deliberately do not await between the two calls.
  const p1 = api.selectTab(first);
  const p2 = api.selectTab(second);
  await Promise.all([p1, p2]);
  const state = api.state();
  const active = state.docs[state.activeIndex];
  return {
    first,
    second,
    activeIndex: state.activeIndex,
    activeName: active?.name,
    activeContent: active?.content,
    editorText: api.editorText()
  };
});

check(
  'rapid switches land on one of the requested tabs',
  switchResult.activeIndex === switchResult.first || switchResult.activeIndex === switchResult.second,
  true
);
check(
  'active tab content matches the store',
  switchResult.editorText === switchResult.activeContent,
  true
);
check(
  'editor shows the tab the store says is active',
  switchResult.editorText.includes(
    switchResult.activeName === 'a.md' ? 'alpha body' : 'charlie body'
  ),
  true
);

// 5. Closing a middle tab must not re-use the wrong DOM node.
const closeIndex = await api(() => {
  const docs = window.__whisperTabs.state().docs;
  return docs.findIndex((doc) => doc.name === 'a.md');
});
const callsBeforePristineClose = (await confirmCalls()).length;
const closeResult = await api(async (index) => {
  const before = window.__whisperTabs.state().docs.length;
  // Two clicks on the same tab, neither awaited: the stable id must make the
  // second close a no-op instead of deleting the next tab.
  await Promise.all([
    window.__whisperTabs.closeTab(index),
    window.__whisperTabs.closeTab(index)
  ]);
  return { before, after: window.__whisperTabs.state().docs.length };
}, closeIndex);
check('double close removes exactly one tab', closeResult.after, closeResult.before - 1);
check('closing a pristine tab asks nothing', (await confirmCalls()).length, callsBeforePristineClose);
await page.waitForFunction(
  () => !Array.from(document.querySelectorAll('.tab .tab-name')).some((el) => el.textContent === 'a.md'),
  null,
  { timeout: 5000 }
);
check('middle tab removed from the label row', (await tabNames()).join(','), 'Untitled.md,saved.md,b.md,c.md');

await page.locator('.tab', { hasText: 'b.md' }).click();
await page.waitForFunction(
  () => window.__whisperTabs.editorText().includes('bravo body'),
  null,
  { timeout: 5000 }
);
check('remaining tab still opens its own content', (await editorText()).includes('bravo body'), true);
check('active tab follows the click', await activeName(), 'b.md');
check(
  'path-backed dirty tab does not make the app unsaveable',
  await api(() => window.__whisperTabs.hasUnsaveable()),
  false
);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

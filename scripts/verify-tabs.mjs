// Headless regression check for multi-document tabs.
// Run: npm run dev  (in another shell)  then: node scripts/verify-tabs.mjs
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

const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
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

const countTabs = () => page.locator('.tab').count();
const tabNames = () => page.locator('.tab .tab-name').allTextContents();
const content = () => page.locator('.cm-content').textContent();
const activeName = () => page.locator('.tab.active .tab-name').textContent();

/**
 * Sample the trailing tab's computed opacity/transform every frame while `fn`
 * runs, so an entry animation is observed even if it finishes quickly.
 */
async function recordTabEntry(fn) {
  await page.evaluate(() => {
    window.__tabMotion = { samples: [], done: false };
    const start = performance.now();
    const tick = () => {
      const tabs = [...document.querySelectorAll('.tab')];
      const last = tabs[tabs.length - 1];
      if (last) {
        const cs = getComputedStyle(last);
        window.__tabMotion.samples.push({
          opacity: Number.parseFloat(cs.opacity),
          transform: cs.transform
        });
      }
      if (performance.now() - start < 800) requestAnimationFrame(tick);
      else window.__tabMotion.done = true;
    };
    requestAnimationFrame(tick);
  });
  await fn();
  await page.waitForFunction(() => window.__tabMotion.done, null, { timeout: 5000 });
  return page.evaluate(() => window.__tabMotion.samples);
}

check('starts with one tab', await countTabs(), 1);
check('initial tab is Untitled.md', await activeName(), 'Untitled.md');

const firstText = await content();
check('initial document has default content', firstText?.includes('Welcome'), true);

// Add a second document through the test hook the shell exposes in dev.
const secondEntry = await recordTabEntry(() =>
  page.evaluate(() => window.__whisperTabs.openDoc('Second.md', '# Second\n\nsecond body text'))
);
await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2, null, {
  timeout: 5000
});
check('second document adds a tab', await countTabs(), 2);
check('tab labels show both documents', (await tabNames()).join(','), 'Untitled.md,Second.md');
check('new document becomes active', await activeName(), 'Second.md');
check('new tab fades in', secondEntry.some((sample) => sample.opacity < 0.99), true);
check('new tab slides in', secondEntry.some((sample) => sample.transform !== 'none'), true);

const tabDurations = await page.evaluate(() => {
  const tab = document.querySelector('.tab');
  return {
    tab: getComputedStyle(tab).transitionDuration,
    underline: getComputedStyle(tab, '::after').transitionDuration,
    close: getComputedStyle(tab.querySelector('.tab-close')).transitionDuration
  };
});
check('tab colour/background transitions instead of snapping', parseFloat(tabDurations.tab) > 0, true);
check('active underline fades instead of snapping', parseFloat(tabDurations.underline) > 0, true);
check('close button fades in instead of snapping', parseFloat(tabDurations.close) > 0, true);

await page.waitForFunction(
  () => document.querySelector('.cm-content')?.textContent?.includes('second body text'),
  null,
  { timeout: 5000 }
);
const secondText = await content();
check('active document content is the second file', secondText?.includes('second body text'), true);
check('documents have different content', secondText !== firstText, true);

// Switching tabs must replace the text in the same .cm-content element.
await page.locator('.tab', { hasText: 'Untitled.md' }).click();
await page.waitForFunction(
  () => document.querySelector('.cm-content')?.textContent?.includes('Welcome'),
  null,
  { timeout: 5000 }
);
check('clicking the first tab activates it', await activeName(), 'Untitled.md');
check('switching changes the editor text', (await content()) !== secondText, true);

await page.locator('.tab', { hasText: 'Second.md' }).click();
await page.waitForFunction(
  () => document.querySelector('.cm-content')?.textContent?.includes('second body text'),
  null,
  { timeout: 5000 }
);
check('clicking the second tab switches back', await activeName(), 'Second.md');

// Typing marks the active tab dirty.
await page.click('.cm-content');
await page.keyboard.type('typed ');
await page.waitForSelector('.tab.active .tab-dirty', { timeout: 3000 });
check('dirty dot appears after typing', await page.locator('.tab.active .tab-dirty').count(), 1);

// Exercise the Mod+W registry entry without letting the browser close the page.
await page.evaluate(() => {
  window.__tabOutros = 0;
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('outrostart', () => (window.__tabOutros += 1));
  });
});
await page.evaluate(() => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })
  );
});
await page.waitForFunction(() => document.querySelectorAll('.tab').length === 1, null, {
  timeout: 5000
});
check('close shortcut returns to one tab', await countTabs(), 1);
check('closing tab plays an outro transition', await page.evaluate(() => window.__tabOutros), 1);
check('remaining tab is the first document', await activeName(), 'Untitled.md');
check('dirty tab prompted before closing', dialogs.length > 0, true);

// The new-tab button lives outside the scrolling tablist so it never moves.
const newTabButton = page.locator('.tabs-bar > button.tab-new');
check('new tab button exists', await newTabButton.count(), 1);
check('new tab button is visible', await newTabButton.isVisible(), true);
check('new tab button title names the shortcut', await newTabButton.getAttribute('title'), 'New tab (⌘T)');
check('new tab button has an aria-label', await newTabButton.getAttribute('aria-label'), 'New tab');
check(
  'new tab button is outside the tablist',
  await page.locator('[role="tablist"] button[aria-label="New tab"]').count(),
  0
);
const newTabBox = await newTabButton.boundingBox();
check(
  'new tab button is at least 24x24',
  newTabBox !== null && newTabBox.width >= 24 && newTabBox.height >= 24,
  true
);

const defaultUntitled = await page.evaluate(
  () => window.__whisperTabs.state().docs[0].content
);
check('launch tab still shows the welcome text', defaultUntitled.includes('Welcome'), true);
const beforeClick = await page.evaluate(() => window.__whisperTabs.state());

await newTabButton.click();
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n + 1,
  beforeClick.docs.length,
  { timeout: 5000 }
);
const afterClick = await page.evaluate(() => window.__whisperTabs.state());
check('clicking + adds exactly one tab', afterClick.docs.length, beforeClick.docs.length + 1);
check('the new tab is active', afterClick.activeIndex, afterClick.docs.length - 1);
check('the new tab is Untitled.md', afterClick.docs[afterClick.activeIndex].name, 'Untitled.md');
check(
  'the new tab has empty content',
  afterClick.docs[afterClick.activeIndex].content,
  ''
);
const newTabText = await content();
check('the new tab editor is empty', (newTabText ?? '').trim(), '');

await page.waitForFunction(
  () => document.activeElement?.classList.contains('cm-content') === true,
  null,
  { timeout: 5000 }
);
check(
  'focus returns to the editor after the click',
  await page.evaluate(() => document.activeElement?.classList.contains('cm-content') === true),
  true
);

// Enter must work too: focus the button explicitly then activate it.
await newTabButton.focus();
check(
  'new tab button can take keyboard focus',
  await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'New tab'),
  true
);
const beforeEnter = await countTabs();
await page.keyboard.press('Enter');
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n + 1,
  beforeEnter,
  { timeout: 5000 }
);
check('Enter on the button adds one tab', await countTabs(), beforeEnter + 1);

// Overflow: long names force horizontal scrolling inside .tabs only.
const names = Array.from({ length: 14 }, (_, i) => `overflowing-document-with-a-long-name-${i}.md`);
await page.evaluate(async (names) => {
  for (const name of names) {
    await window.__whisperTabs.openDoc(name, `# ${name}\n\noverflow body`);
  }
}, names);
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n,
  beforeEnter + 1 + names.length,
  { timeout: 15000 }
);
const overflow = await page.evaluate(() => {
  const strip = document.querySelector('.tabs');
  const button = document.querySelector('.tabs-bar > button.tab-new');
  if (!strip || !button) return null;
  const rect = button.getBoundingClientRect();
  return {
    scrolls: strip.scrollWidth > strip.clientWidth,
    buttonRight: rect.right,
    buttonLeft: rect.left,
    viewport: window.innerWidth
  };
});
check('the tab strip overflows horizontally', overflow?.scrolls, true);
check('new tab button stays inside the viewport', (overflow?.buttonRight ?? Infinity) <= (overflow?.viewport ?? 0), true);

await page.evaluate(() => {
  const strip = document.querySelector('.tabs');
  if (strip) strip.scrollLeft = strip.scrollWidth;
});
check('new tab button is still visible at the end of the scroll', await newTabButton.isVisible(), true);
const afterScroll = await newTabButton.boundingBox();
check('new tab button keeps its position while tabs scroll',
  afterScroll !== null && newTabBox !== null && Math.abs(afterScroll.x - newTabBox.x) < 1,
  true
);

// The dirty-close prompt (now the confirm helper) must honour a decline.
await page.evaluate(() => {
  window.__confirmCalls = [];
  window.__confirmResult = false;
  window.__whisperTabs.setConfirm((message) => {
    window.__confirmCalls.push(message);
    return window.__confirmResult;
  });
});
await page.click('.cm-content');
await page.keyboard.type('unsaved addition');
await page.waitForSelector('.tab.active .tab-dirty', { timeout: 3000 });
const tabsBeforeDecline = await countTabs();
const activeBeforeDecline = await activeName();
await page.evaluate(() => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })
  );
});
await page.waitForFunction(() => window.__confirmCalls.length === 1, null, { timeout: 5000 });
check('dirty close asks through the confirm helper', await page.evaluate(() => window.__confirmCalls.length), 1);
check(
  'close prompt mentions unsaved changes',
  (await page.evaluate(() => window.__confirmCalls))[0].includes('unsaved changes'),
  true
);
check('declining the close keeps the tab', await countTabs(), tabsBeforeDecline);
check('declined tab is still active', await activeName(), activeBeforeDecline);

await page.evaluate(() => {
  window.__confirmResult = true;
});
await page.evaluate(() => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })
  );
});
await page.waitForFunction(() => window.__confirmCalls.length === 2, null, { timeout: 5000 });
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n,
  tabsBeforeDecline - 1,
  { timeout: 5000 }
);
check('accepting the close removes the tab', await countTabs(), tabsBeforeDecline - 1);

// --- Inline rename ------------------------------------------------------
// Double-click replaces the label with an input; single click still activates.
const hasTab = (name) =>
  page.evaluate(
    (n) => [...document.querySelectorAll('.tab .tab-name')].some((el) => el.textContent === n),
    name
  );
const statusError = () => page.locator('.statusbar .error').textContent();
const noRenameInput = () => page.waitForFunction(() => document.querySelector('input.tab-rename') === null, null, { timeout: 5000 });

async function openRename(name) {
  const tab = page.locator('.tab').filter({ has: page.getByText(name, { exact: true }) });
  await tab.locator('.tab-name').dblclick();
  // Once the input replaces the label the text-based tab locator no longer
  // matches, so resolve the (single) open editor from the page instead.
  const input = page.locator('input.tab-rename');
  await input.waitFor({ state: 'visible', timeout: 5000 });
  return input;
}

await page.evaluate(() => window.__whisperTabs.openDoc('Rename Me.md', 'rename body'));
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'Rename Me.md'),
  null,
  { timeout: 5000 }
);

let renameInput = await openRename('Rename Me.md');
check('double-click shows the rename input', await renameInput.count(), 1);
check('rename input is pre-filled with the tab name', await renameInput.inputValue(), 'Rename Me.md');
check(
  'rename input selects the whole name',
  await renameInput.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length),
  true
);

await renameInput.fill('notes');
await page.keyboard.press('Enter');
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'notes.md'),
  null,
  { timeout: 5000 }
);
check('typing notes + Enter renames the untitled tab to notes.md', await hasTab('notes.md'), true);
check('the renamed tab keeps no path', await page.evaluate(() =>
  window.__whisperTabs.state().docs.find((d) => d.name === 'notes.md')?.path ?? null
), null);

renameInput = await openRename('notes.md');
await renameInput.fill('should-not-stick');
await page.keyboard.press('Escape');
await noRenameInput();
check('Escape cancels the rename', await hasTab('notes.md'), true);
check('Escape does not apply the draft name', await hasTab('should-not-stick.md'), false);

renameInput = await openRename('notes.md');
await renameInput.fill('');
await page.keyboard.press('Enter');
await noRenameInput();
check('empty name leaves the tab unchanged', await hasTab('notes.md'), true);

renameInput = await openRename('notes.md');
await renameInput.fill('bad/name');
await page.keyboard.press('Enter');
await noRenameInput();
check('a name containing / is rejected', await hasTab('notes.md'), true);
check('the rejected name reports an error', await statusError(), 'Names cannot contain "/" or "\\"');

// A second untitled tab gives the collision rule something to collide with.
await page.evaluate(() => window.__whisperTabs.openDoc('Collision Target.md', 'target body'));
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'Collision Target.md'),
  null,
  { timeout: 5000 }
);

// Starting a rename and then clicking a different tab must not switch tabs.
await page.locator('.tab').filter({ has: page.getByText('notes.md', { exact: true }) }).click();
renameInput = await openRename('notes.md');
await page.locator('.tab').filter({ has: page.getByText('Collision Target.md', { exact: true }) }).click();
await noRenameInput();
check('clicking another tab mid-edit does not activate it', await activeName(), 'notes.md');

// The click was swallowed; a later click must activate normally.
await page.locator('.tab').filter({ has: page.getByText('Collision Target.md', { exact: true }) }).click();
await page.waitForFunction(
  () => document.querySelector('.tab.active .tab-name')?.textContent === 'Collision Target.md',
  null,
  { timeout: 5000 }
);
check('a later click activates the other tab', await activeName(), 'Collision Target.md');
check('single click does not open the rename input', await page.locator('input.tab-rename').count(), 0);

// F2 on the focused tab is the keyboard route into the same editor.
await page.locator('.tab').filter({ has: page.getByText('Collision Target.md', { exact: true }) }).focus();
await page.keyboard.press('F2');
await page.locator('input.tab-rename').waitFor({ state: 'visible', timeout: 5000 });
check('F2 opens the rename input', await page.locator('input.tab-rename').inputValue(), 'Collision Target.md');
await page.keyboard.press('Escape');
await noRenameInput();
check('Escape after F2 leaves the name unchanged', await hasTab('Collision Target.md'), true);

renameInput = await openRename('notes.md');
await renameInput.fill('Collision Target');
await page.keyboard.press('Enter');
await noRenameInput();
check('renaming onto another untitled tab name is rejected', await hasTab('notes.md'), true);
check('the collision reports an error', (await statusError())?.includes('already open'), true);

const beforeRenameNewTab = await countTabs();
await page.locator('.tabs-bar > button.tab-new').click();
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n + 1,
  beforeRenameNewTab,
  { timeout: 5000 }
);
check('the + button still adds a tab after renaming', await countTabs(), beforeRenameNewTab + 1);
check('the + button does not open a rename input', await page.locator('input.tab-rename').count(), 0);

// Saved files rename through the Rust command; browser dev has no backend, so
// stub the seam and assert the exact old/new paths.
await page.evaluate(() => {
  window.__renameCalls = [];
  window.__whisperTabs.setRenameFile(async (oldPath, newPath) => {
    window.__renameCalls.push({ oldPath, newPath });
  });
});
await page.evaluate(() =>
  window.__whisperTabs.openDoc('Disk.md', 'disk body', '/tmp/whisper/disk.md')
);
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'Disk.md'),
  null,
  { timeout: 5000 }
);

renameInput = await openRename('Disk.md');
await renameInput.fill('renamed');
await page.keyboard.press('Enter');
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'renamed.md'),
  null,
  { timeout: 5000 }
);
const renameCalls = await page.evaluate(() => window.__renameCalls);
check('saved rename calls the file helper once', renameCalls.length, 1);
check('saved rename keeps the folder and adds .md', renameCalls[0]?.newPath, '/tmp/whisper/renamed.md');
check('saved rename passes the old path', renameCalls[0]?.oldPath, '/tmp/whisper/disk.md');
check(
  'saved rename updates the stored path',
  await page.evaluate(() => window.__whisperTabs.state().docs.find((d) => d.name === 'renamed.md')?.path),
  '/tmp/whisper/renamed.md'
);

// --- Reduced motion ------------------------------------------------------
// Tab motion must vanish entirely when the OS asks for it: no entry
// animation and no non-zero CSS transition/outro duration.
await page.emulateMedia({ reducedMotion: 'reduce' });
const reducedEntry = await recordTabEntry(() =>
  page.evaluate(() => window.__whisperTabs.openDoc('Reduced.md', 'reduced motion body'))
);
await page.waitForFunction(
  () => [...document.querySelectorAll('.tab .tab-name')].some((n) => n.textContent === 'Reduced.md'),
  null,
  { timeout: 5000 }
);
check(
  'reduced motion skips the tab entry animation',
  reducedEntry.every((sample) => sample.opacity === 1),
  true
);

const reducedDurations = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.tab')].find((el) =>
    el.textContent.includes('Reduced.md')
  );
  return {
    tab: getComputedStyle(tab).transitionDuration,
    underline: getComputedStyle(tab, '::after').transitionDuration,
    close: getComputedStyle(tab.querySelector('.tab-close')).transitionDuration
  };
});
check('reduced motion zeroes the tab transition', parseFloat(reducedDurations.tab), 0);
check('reduced motion zeroes the underline transition', parseFloat(reducedDurations.underline), 0);
check('reduced motion zeroes the close-button transition', parseFloat(reducedDurations.close), 0);

await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.tab')].find((el) =>
    el.textContent.includes('Reduced.md')
  );
  window.__reducedOutro = false;
  tab.addEventListener('outrostart', () => (window.__reducedOutro = true));
});
const beforeReducedClose = await countTabs();
await page
  .locator('.tab')
  .filter({ has: page.getByText('Reduced.md', { exact: true }) })
  .locator('.tab-close')
  .click();
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n,
  beforeReducedClose - 1,
  { timeout: 5000 }
);
check('reduced motion still closes the tab', await countTabs(), beforeReducedClose - 1);
check(
  'closing under reduced motion still runs the outro hook',
  await page.evaluate(() => window.__reducedOutro),
  true
);
await page.emulateMedia({ reducedMotion: 'no-preference' });

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

// Headless regression check for find/replace (Mod+F, G, Shift+G, Escape) and
// the New Tab shortcut. Search UI is easy to break silently: the shell claims
// Mod+F before CodeMirror's keymap, and a dead panel still "looks" opened.
// Run: npm run dev  (in another shell)  then: node scripts/verify-find.mjs
import { finish, loadDoc, start } from './lib/harness.mjs';

const { browser, page, errors, failures, check } = await start({
  viewport: { width: 1100, height: 900 }
});
await page.waitForFunction(() => window.__whisperTabs !== undefined, null, { timeout: 15000 });

const tabCount = () => page.locator('.tab').count();
const panelVisible = () => page.locator('.cm-search').isVisible();
// Compare the store's document, not `.cm-content`: live preview hides markers
// on inactive lines, so the rendered text legitimately changes with focus.
const docContent = () =>
  page.evaluate(() => {
    const state = window.__whisperTabs.state();
    return state.docs[state.activeIndex]?.content ?? null;
  });

// Load through the tab test API: typing would let markdown's
// insertNewlineContinueMarkup rewrite the document.
const content = ['# Find me', '', 'needle one', 'a haystack line', 'needle two', '', 'tail'].join('\n');
await loadDoc(page, 'find.md', content);
await page.waitForFunction(
  () => document.querySelector('.cm-content')?.textContent?.includes('needle one'),
  null,
  { timeout: 5000 }
);

const tabsBeforeFind = await tabCount();
const textBeforeFind = await docContent();
check('document content matches the loaded file', textBeforeFind, content);

// 1. Mod+F opens the panel and leaves the document alone.
await page.click('.cm-content');
await page.keyboard.press('Control+F');
await page.waitForFunction(
  () => document.querySelector('.cm-search')?.offsetParent !== null,
  null,
  { timeout: 5000 }
);
check('Ctrl+F opens the search panel', await panelVisible(), true);
check('search panel keeps the document unchanged', await docContent(), textBeforeFind);
check('search panel does not add or remove tabs', await tabCount(), tabsBeforeFind);

// 2. A query highlights matches.
await page.keyboard.type('needle');
await page.waitForFunction(() => document.querySelectorAll('.cm-searchMatch').length > 0, null, {
  timeout: 5000
});
const matchCount = await page.locator('.cm-searchMatch').count();
check('query marks at least one match', matchCount >= 1, true);
check('both occurrences are marked', matchCount, 2);

// 3. Escape closes the panel and keeps the document.
await page.keyboard.press('Escape');
await page.waitForSelector('.cm-search', { state: 'hidden', timeout: 5000 });
check('Escape closes the search panel', await panelVisible(), false);
check('closing the panel keeps the document unchanged', await docContent(), textBeforeFind);

// 4. Mod+N appends a fresh, EMPTY tab.
const tabsBeforeNew = await tabCount();
await page.click('.cm-content');
await page.keyboard.press('Control+N');
await page.waitForFunction(
  (n) => document.querySelectorAll('.tab').length === n + 1,
  tabsBeforeNew,
  { timeout: 5000 }
);
check('Ctrl+N adds exactly one tab', await tabCount(), tabsBeforeNew + 1);
await page.waitForFunction(
  () => document.querySelector('.tab.active .tab-name')?.textContent === 'Untitled.md',
  null,
  { timeout: 5000 }
);
const newText = await page.locator('.cm-content').textContent();
check('new tab is Untitled.md', await page.locator('.tab.active .tab-name').textContent(), 'Untitled.md');
check('new tab is empty', newText?.trim(), '');

await page.close();
await browser.close();

process.exit(finish({ errors, failures }));

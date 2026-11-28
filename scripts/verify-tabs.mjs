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

check('starts with one tab', await countTabs(), 1);
check('initial tab is Untitled.md', await activeName(), 'Untitled.md');

const firstText = await content();
check('initial document has default content', firstText?.includes('Welcome'), true);

// Add a second document through the test hook the shell exposes in dev.
await page.evaluate(() =>
  window.__whisperTabs.openDoc('Second.md', '# Second\n\nsecond body text')
);
await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2, null, {
  timeout: 5000
});
check('second document adds a tab', await countTabs(), 2);
check('tab labels show both documents', (await tabNames()).join(','), 'Untitled.md,Second.md');
check('new document becomes active', await activeName(), 'Second.md');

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
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })
  );
});
await page.waitForFunction(() => document.querySelectorAll('.tab').length === 1, null, {
  timeout: 5000
});
check('close shortcut returns to one tab', await countTabs(), 1);
check('remaining tab is the first document', await activeName(), 'Untitled.md');
check('dirty tab prompted before closing', dialogs.length > 0, true);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

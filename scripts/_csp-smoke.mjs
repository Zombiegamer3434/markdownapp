import { chromium } from 'playwright';

const PORT = process.env.PORT ?? '4174';
const CSP =
  "default-src 'self'; " +
  "script-src 'self'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: asset: http://asset.localhost https:; " +
  "font-src 'self' data:; " +
  "connect-src 'self' ipc: http://ipc.localhost; " +
  "object-src 'none'; base-uri 'self'; form-action 'none'";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const violations = [];

await page.route('**/*', async (route) => {
  const request = route.request();
  if (request.resourceType() !== 'document') return route.continue();
  const response = await route.fetch();
  await route.fulfill({
    response,
    headers: { ...response.headers(), 'content-security-policy': CSP }
  });
});

page.on('console', (m) => {
  const text = m.text();
  if (/Content Security Policy|Refused to/i.test(text) || m.type() === 'error') {
    violations.push(`${m.type()}: ${text}`);
  }
});
page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.click('.cm-content');
await page.keyboard.press('Control+a');
await page.keyboard.type('**bold** and `code` and\n\n- [ ] task\n\n| a | b |\n| - | - |\n| 1 | 2 |');
await page.waitForTimeout(800);

const state = await page.evaluate(() => ({
  editorText: document.querySelector('.cm-content')?.textContent?.slice(0, 60),
  bold: !!document.querySelector('.cm-content strong, .cm-content .ͼm, .cm-content span'),
  styleTags: document.querySelectorAll('style').length,
  table: document.querySelectorAll('.ty-table-header').length,
  task: document.querySelectorAll('.ty-task').length
}));

console.log(JSON.stringify({ state, violations }, null, 1));
await browser.close();
process.exit(violations.length === 0 ? 0 : 1);

// Shared Playwright harness for the headless verify-*.mjs suites.
//
// Every suite used to repeat the same launch/goto/error-collection/check/finish
// block. This module is the one place for that plumbing; suites still own their
// fixtures and assertions, so a failure message stays specific to its feature.
//
// Usage:
//   import { start, loadDoc, finish } from './lib/harness.mjs';
//   const { page, errors, failures, check, fail } = await start();
//   await loadDoc(page, 'fixture.md', content);
//   process.exit(finish({ errors, failures }));
import { chromium } from 'playwright';

/** App URL used by `npm run dev`; `verify-all.mjs` overrides it with APP_URL. */
export const APP_URL = process.env.APP_URL ?? 'http://localhost:1420';

/**
 * Launch Chromium, open a page, collect page/console errors and return the
 * `check`/`fail` helpers every suite uses.
 *
 * `goto: false` skips navigation for suites that need to install seams first.
 * Passing an existing `browser` reuses it (multi-page suites such as the cursor
 * check still share one process).
 */
export async function start({
  viewport = { width: 1100, height: 900 },
  url = APP_URL,
  colorScheme,
  browser,
  errors = [],
  failures = [],
  goto = true
} = {}) {
  const activeBrowser = browser ?? (await chromium.launch());
  const page = await activeBrowser.newPage({
    viewport,
    ...(colorScheme ? { colorScheme } : {})
  });

  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  if (goto) {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('.cm-content', { timeout: 15000 });
  }

  function check(name, actual, expected) {
    if (actual === expected) {
      console.log(`ok - ${name}`);
    } else {
      failures.push(
        `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    }
  }

  function fail(message) {
    failures.push(message);
  }

  return { browser: activeBrowser, page, errors, failures, check, fail, url };
}

/**
 * Replace the active document through the DEV-only tab API. Typing does not
 * work for fixtures: CodeMirror's markdown keymap rewrites `- ` items and
 * fences as they are entered.
 */
export async function loadDoc(page, name, content) {
  await page.evaluate(
    async ({ docName, docText }) => {
      if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
      await window.__whisperTabs.openDoc(docName, docText);
    },
    { docName: name, docText: content }
  );
}

/**
 * Print the collected errors/failures and the suite's RESULT line.
 * Returns the process exit code (0 = pass) so callers can
 * `process.exit(finish({ errors, failures }))`.
 */
export function finish({ errors = [], failures = [] } = {}) {
  if (errors.length > 0) console.log('errors:', errors);
  if (failures.length > 0) console.log('failures:', failures);
  const pass = failures.length === 0 && errors.length === 0;
  console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
  return pass ? 0 : 1;
}

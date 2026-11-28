#!/usr/bin/env node
// Production-bundle smoke test.
//
// `verify-all.mjs` builds with NODE_ENV=development so the Playwright suites
// can drive `import.meta.env.DEV` seams. That means every other suite exercises
// a bundle that is not what ships. This script builds the real production
// bundle (`npm run build`, NODE_ENV=production), serves `dist/` with
// `vite preview`, and checks that the shipped app boots, renders the welcome
// document and accepts typing — with no DEV seams and under the production CSP
// from tauri.conf.json (injected here because vite preview does not send it).
//
// What it does not cover: native Tauri IPC (open/save dialogs, menus), macOS
// window chrome, and the update commands. Those need a packaged app.
//
// Usage:
//   node scripts/verify-prod.mjs [--port 4180] [--no-build]
//
// Exits non-zero if the build, preview server, CSP, or assertions fail.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_PORT = 4180;
const SERVER_TIMEOUT_MS = 30_000;
const BUILD_TIMEOUT_MS = 240_000;
const IS_WINDOWS = process.platform === 'win32';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const MARKER = `prod-smoke-${Date.now().toString(36)}`;

const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const portArg = args.find((arg) => arg.startsWith('--port='))?.split('=')[1];
const portFlagIndex = args.indexOf('--port');
const requestedPort = Number(
  portArg ?? (portFlagIndex >= 0 ? args[portFlagIndex + 1] : process.env.PORT) ?? DEFAULT_PORT
);

const failures = [];
const pageErrors = [];

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function killTree(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (IS_WINDOWS) child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

async function findFreePort(start) {
  for (let port = start; port < start + 100; port++) {
    if (await portIsFree(port)) return port;
  }
  throw new Error(`no free port in ${start}–${start + 99}`);
}

/** Production CSP from the Tauri config — the same policy the webview applies. */
async function productionCsp() {
  const config = JSON.parse(
    await readFile(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')
  );
  const csp = config?.app?.security?.csp;
  if (typeof csp !== 'string' || csp.trim() === '') {
    throw new Error('tauri.conf.json has no production CSP');
  }
  return csp;
}

function runBuild() {
  return new Promise((resolve) => {
    console.log('▸ Building production bundle (NODE_ENV=production npm run build)\n');
    const child = spawn(IS_WINDOWS ? 'npm.cmd' : 'npm', ['run', 'build'], {
      cwd: ROOT,
      // Explicit: the DEV test seams must not leak into the shipped bundle.
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: 'inherit',
      detached: !IS_WINDOWS
    });
    const timer = setTimeout(() => {
      console.error(`\nbuild timed out after ${BUILD_TIMEOUT_MS / 1000}s`);
      killTree(child, 'SIGKILL');
    }, BUILD_TIMEOUT_MS);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve(code ?? (signal ? 1 : 0));
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      console.error(`build failed to start: ${error.message}`);
      resolve(1);
    });
  });
}

async function waitForServer(url, preview) {
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (preview.exitCode !== null) {
      throw new Error(`preview exited early with code ${preview.exitCode}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`preview did not answer on ${url} within ${SERVER_TIMEOUT_MS / 1000}s`);
}

async function stopPreview(preview) {
  if (!preview || preview.exitCode !== null) return;
  const exited = new Promise((resolve) => preview.once('exit', resolve));
  killTree(preview, 'SIGTERM');
  const killTimer = setTimeout(() => killTree(preview, 'SIGKILL'), 3000);
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  clearTimeout(killTimer);
}

async function main() {
  if (!noBuild) {
    const buildCode = await runBuild();
    if (buildCode !== 0) {
      console.log('\nRESULT: FAIL (production build failed)');
      process.exitCode = buildCode || 1;
      return;
    }
  } else {
    console.log('▸ Skipping build (--no-build); using the existing dist/\n');
  }

  const csp = await productionCsp();
  const port = await findFreePort(
    Number.isFinite(requestedPort) && requestedPort > 0 ? requestedPort : DEFAULT_PORT
  );
  const url = `http://127.0.0.1:${port}/`;
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

  console.log(`▸ Starting preview on ${url}\n`);
  const preview = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WINDOWS }
  );
  let previewLog = '';
  preview.stdout.on('data', (chunk) => {
    previewLog = (previewLog + chunk.toString()).slice(-4000);
  });
  preview.stderr.on('data', (chunk) => {
    previewLog = (previewLog + chunk.toString()).slice(-4000);
  });

  let browser = null;
  try {
    try {
      await waitForServer(url, preview);
    } catch (error) {
      console.error(error.message);
      if (previewLog.trim()) console.error(previewLog.trim());
      throw error;
    }

    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });

    page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      const text = message.text();
      if (
        message.type() === 'error' ||
        /Content Security Policy|Refused to/i.test(text)
      ) {
        pageErrors.push(`${message.type()}: ${text}`);
      }
    });

    // vite preview does not send the webview's CSP; inject the real one so a
    // production-only CSP violation fails this test instead of shipping.
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': csp }
      });
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#app', { timeout: 15_000 });
    await page.waitForSelector('.cm-content', { timeout: 15_000 });

    check('no DEV test seams in the production bundle', await page.evaluate(() => '__whisperTabs' in window), false);

    const welcome = await page.evaluate(() => {
      const content = document.querySelector('.cm-content');
      return {
        text: content?.textContent ?? '',
        lines: document.querySelectorAll('.cm-line').length,
        visible: content ? getComputedStyle(content).visibility !== 'hidden' : false
      };
    });
    check('#app and the editor are visible', welcome.visible, true);
    check('the welcome document rendered', welcome.text.includes('Welcome'), true);
    check(
      'welcome body text rendered',
      welcome.text.includes('barebones Typora-like editor'),
      true
    );
    check('the document has multiple lines', welcome.lines > 5, true);

    const before = await page.evaluate(
      () => document.querySelector('.cm-content')?.textContent?.length ?? 0
    );

    await page.click('.cm-content');
    await page.keyboard.press(`${MOD}+End`);
    await page.keyboard.type(`\n${MARKER}`);
    await page.waitForFunction(
      (marker) => document.querySelector('.cm-content')?.textContent?.includes(marker),
      MARKER,
      { timeout: 5_000 }
    );

    const after = await page.evaluate(() => ({
      length: document.querySelector('.cm-content')?.textContent?.length ?? 0,
      text: document.querySelector('.cm-content')?.textContent ?? ''
    }));
    check('typing changes the document', after.length > before, true);
    check('typed text is rendered', after.text.includes(MARKER), true);

    // Tab title comes from the real store, not a test seam.
    check(
      'the default tab is Untitled.md',
      (await page.textContent('.tab .tab-name'))?.trim(),
      'Untitled.md'
    );

    check('no page, console or CSP errors', pageErrors.length, 0);
  } catch (error) {
    failures.push(`fatal: ${error.message}`);
  } finally {
    if (browser) await browser.close();
    await stopPreview(preview);
  }

  if (pageErrors.length > 0) console.log('errors:', pageErrors);
  if (failures.length > 0) console.log('failures:', failures);
  const pass = failures.length === 0;
  console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exitCode = pass ? 0 : 1;
}

await main();

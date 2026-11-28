#!/usr/bin/env node
// One command to verify Whisper end to end:
//
//   1. build and smoke-test the real production bundle (scripts/verify-prod.mjs)
//   2. build the app for the test suites (svelte-check + vite build)
//   3. serve the build with `vite preview` on a free port
//   4. run every scripts/verify-*.mjs sequentially against that URL
//
// The preview build runs with NODE_ENV=development because the Playwright
// suites drive a few `import.meta.env.DEV`-only seams in the shell. The shipped
// bundle is covered first by verify-prod.mjs, which builds NODE_ENV=production
// and is deliberately not part of the auto-discovered suite list.
//
// Usage:
//   node scripts/verify-all.mjs [--no-build] [--port 4173]
//
// --no-build skips both builds (including the production smoke test) and runs
// the suites against the existing dist/.
//
// Exits non-zero if the build, the preview server, or any suite fails.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPTS_DIR = path.join(ROOT, 'scripts');
const PROD_SCRIPT = 'verify-prod.mjs';
const DEFAULT_PORT = 4173;
const SERVER_TIMEOUT_MS = 30_000;
const SCRIPT_TIMEOUT_MS = 180_000;
const IS_WINDOWS = process.platform === 'win32';

const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const portArg = args.find((a) => a.startsWith('--port='))?.split('=')[1];
const portFlagIndex = args.indexOf('--port');
const requestedPort = Number(
  portArg ?? (portFlagIndex >= 0 ? args[portFlagIndex + 1] : process.env.PORT) ?? DEFAULT_PORT
);

function npmCommand() {
  return IS_WINDOWS ? 'npm.cmd' : 'npm';
}

function killTree(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    // Negative pid targets the whole process group so npm/vite children die too.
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

function runBuild() {
  return new Promise((resolve) => {
    console.log('▸ Building (npm run build)\n');
    const child = spawn(npmCommand(), ['run', 'build'], {
      cwd: ROOT,
      // See the header comment: the suites need the DEV-only test seams.
      env: { ...process.env, NODE_ENV: 'development' },
      stdio: 'inherit'
    });
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    child.on('error', (error) => {
      console.error(`build failed to start: ${error.message}`);
      resolve(1);
    });
  });
}

async function waitForServer(url) {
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

function stopPreview() {
  if (!preview || previewStopped) return Promise.resolve();
  previewStopped = true;
  const exited = new Promise((resolve) => {
    if (preview.exitCode !== null) resolve();
    else preview.once('exit', resolve);
  });
  killTree(preview, 'SIGTERM');
  const killTimer = setTimeout(() => killTree(preview, 'SIGKILL'), 3000);
  return Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, 5000))
  ]).then(() => clearTimeout(killTimer));
}

function runScript(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    let timedOut = false;
    const child = spawn(process.execPath, [path.join(SCRIPTS_DIR, file)], {
      cwd: ROOT,
      env: { ...process.env, APP_URL: appUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !IS_WINDOWS
    });
    currentScript = child;

    const record = (chunk) => {
      const text = chunk.toString();
      output = (output + text).slice(-8000);
    };
    child.stdout.on('data', (chunk) => {
      record(chunk);
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      record(chunk);
      process.stderr.write(chunk);
    });

    const killTimer = setTimeout(() => {
      timedOut = true;
      killTree(child, 'SIGKILL');
    }, SCRIPT_TIMEOUT_MS);

    const finish = (code, signal) => {
      clearTimeout(killTimer);
      currentScript = null;
      resolve({
        file,
        ok: !timedOut && code === 0,
        code,
        signal,
        timedOut,
        ms: Date.now() - started,
        output
      });
    };
    child.on('exit', finish);
    child.on('error', (error) => {
      output += `\n${error.message}`;
      finish(1, null);
    });
  });
}

let preview = null;
let previewStopped = false;
let currentScript = null;
let interrupted = false;
let appUrl = '';

async function shutdown(signal) {
  interrupted = true;
  if (currentScript) killTree(currentScript, 'SIGKILL');
  await stopPreview();
  if (signal) {
    console.log(`\nInterrupted (${signal}); preview server stopped.`);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
// Last-resort synchronous cleanup if we exit without unwinding.
process.on('exit', () => killTree(preview, 'SIGKILL'));

function formatMs(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function printSummary(results, totalMs) {
  const nameWidth = Math.max('suite'.length, ...results.map((r) => r.file.length));
  const line = '─'.repeat(nameWidth + 18);
  console.log(`\n${line}`);
  console.log(`  ${'SUITE'.padEnd(nameWidth)}  RESULT   TIME`);
  console.log(line);
  for (const result of results) {
    const status = result.ok ? 'PASS' : 'FAIL';
    console.log(`  ${result.file.padEnd(nameWidth)}  ${status.padEnd(6)}  ${formatMs(result.ms)}`);
  }
  console.log(line);
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const suffix = failed > 0 ? `, ${failed} failed` : '';
  console.log(`  ${passed}/${results.length} passed${suffix} in ${formatMs(totalMs)}\n`);
}

async function main() {
  const started = Date.now();
  const results = [];
  const port = await findFreePort(
    Number.isFinite(requestedPort) && requestedPort > 0 ? requestedPort : DEFAULT_PORT
  );
  appUrl = `http://localhost:${port}`;

  if (!noBuild) {
    // The shipped bundle first: build production, boot it, assert it edits.
    console.log(`\n▸ ${PROD_SCRIPT} (production bundle)`);
    const prodResult = await runScript(PROD_SCRIPT);
    results.push(prodResult);
    if (!prodResult.ok) {
      printSummary(results, Date.now() - started);
      console.error(`\n--- ${PROD_SCRIPT} (tail) ---`);
      console.error(prodResult.output.trim().split('\n').slice(-30).join('\n'));
      console.log(`RESULT: FAIL (${PROD_SCRIPT})`);
      process.exitCode = 1;
      return;
    }

    const buildCode = await runBuild();
    if (buildCode !== 0) {
      console.error('\nRESULT: FAIL (build failed)');
      process.exitCode = buildCode || 1;
      return;
    }
  } else {
    console.log('▸ Skipping build (--no-build); using existing dist/\n');
  }

  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  console.log(`▸ Starting preview on ${appUrl}\n`);
  preview = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !IS_WINDOWS
    }
  );
  let previewLog = '';
  preview.stdout.on('data', (chunk) => {
    previewLog = (previewLog + chunk.toString()).slice(-4000);
  });
  preview.stderr.on('data', (chunk) => {
    previewLog = (previewLog + chunk.toString()).slice(-4000);
  });
  preview.on('error', (error) => {
    previewLog = `${previewLog}\n${error.message}`.slice(-4000);
  });

  try {
    await waitForServer(appUrl);
  } catch (error) {
    console.error(`\n${error.message}`);
    if (previewLog.trim()) console.error(previewLog.trim());
    await stopPreview();
    console.error('\nRESULT: FAIL (preview server)');
    process.exitCode = 1;
    return;
  }

  const entries = await readdir(SCRIPTS_DIR);
  const scripts = entries
    .filter(
      (file) =>
        /^verify-.*\.mjs$/.test(file) && file !== 'verify-all.mjs' && file !== PROD_SCRIPT
    )
    .sort();

  if (scripts.length === 0) {
    console.error('no verify-*.mjs scripts found');
    await stopPreview();
    process.exitCode = 1;
    return;
  }

  for (const file of scripts) {
    if (interrupted) break;
    console.log(`\n▸ ${file}`);
    const result = await runScript(file);
    results.push(result);
    if (result.timedOut) {
      console.error(`  timed out after ${SCRIPT_TIMEOUT_MS / 1000}s`);
    } else if (!result.ok) {
      console.error(`  exited with ${result.signal ?? result.code}`);
    }
  }

  await stopPreview();

  printSummary(results, Date.now() - started);

  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    console.log(`RESULT: FAIL (${failed.map((r) => r.file).join(', ')})`);
    // Show the tail of failed suites again so the failure is visible above the fold.
    for (const result of failed) {
      console.error(`\n--- ${result.file} (tail) ---`);
      console.error(result.output.trim().split('\n').slice(-30).join('\n'));
    }
    process.exitCode = 1;
    return;
  }

  console.log('RESULT: PASS');
}

await main();

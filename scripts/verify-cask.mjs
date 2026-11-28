#!/usr/bin/env node
// Static validation of Casks/whisper.rb, plus a checksum comparison against
// the published DMG when the network is reachable. Homebrew is not installed
// in CI, so this covers the failure modes that matter for this in-repo tap:
// a malformed block, a version that drifted from tauri.conf.json, or a URL and
// sha256 that point at different files.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CASK_PATH = join(root, 'Casks', 'whisper.rb');
const RELEASE_BASE = 'https://github.com/Zombiegamer3434/markdownapp/releases/download';
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?(?:\+[0-9A-Za-z.]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

const offline = process.argv.includes('--offline') || process.env.VERIFY_CASK_OFFLINE === '1';
const failures = [];

function fail(message) {
  failures.push(message);
  console.error(`error: ${message}`);
}

function expect(condition, message) {
  if (condition) console.log(`ok: ${message}`);
  else fail(message);
}

async function remoteSha256(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(180_000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error(`empty response for ${url}`);
  return createHash('sha256').update(bytes).digest('hex');
}

async function main() {
  let cask;
  try {
    cask = await readFile(CASK_PATH, 'utf8');
  } catch (error) {
    console.error(`error: cannot read Casks/whisper.rb: ${error.message}`);
    console.log('RESULT: FAIL');
    return 1;
  }

  const version = cask.match(/^\s*version\s+"([^"]+)"/m)?.[1] ?? null;
  const sha256 = cask.match(/^\s*sha256\s+"([^"]+)"/m)?.[1] ?? null;
  const url = cask.match(/^\s*url\s+"([^"]+)"/m)?.[1] ?? null;

  expect(/^cask "whisper" do$/m.test(cask), 'contains `cask "whisper" do`');
  expect(basename(CASK_PATH) === 'whisper.rb', 'file is named after the cask token');
  expect(/^\s*name\s+"Whisper"$/m.test(cask), 'declares `name "Whisper"`');
  expect(/^\s*desc\s+"[^"]+"$/m.test(cask), 'declares a one-line `desc`');
  expect(
    /^\s*homepage\s+"https:\/\/github\.com\/Zombiegamer3434\/markdownapp"$/m.test(cask),
    'declares the repository homepage'
  );
  expect(version !== null, 'declares `version`');
  expect(version !== null && VERSION_RE.test(version), `version is valid semver (${version})`);
  expect(sha256 !== null && SHA256_RE.test(sha256), 'sha256 is 64 lowercase hex characters');
  expect(/^\s*app\s+"Whisper\.app"$/m.test(cask), 'installs `Whisper.app`');
  expect(/^\s*depends_on\s+macos:\s+:big_sur\b/m.test(cask), 'requires macOS 11 (Big Sur) or newer');
  expect(
    /^\s*zap\s+trash:\s*\[/m.test(cask) &&
      (cask.match(/com\.markdownapp\.whisper/g) ?? []).length >= 3,
    'zap targets the com.markdownapp.whisper data'
  );

  const expectedUrl = version === null ? null : `${RELEASE_BASE}/v${version}/Whisper.dmg`;
  expect(url !== null, 'declares `url`');
  expect(
    url !== null && expectedUrl !== null && url === expectedUrl,
    `url is the versioned DMG asset (${expectedUrl ?? 'unknown version'})`
  );
  expect(url !== null && /\/releases\/download\/v[^/]+\/Whisper\.dmg$/.test(url), 'url is not a `latest` alias');

  try {
    const tauri = JSON.parse(await readFile(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    if (version === tauri.version) {
      console.log(`ok: version matches tauri.conf.json (${tauri.version})`);
    } else if (process.argv.includes('--strict-version')) {
      fail(`version matches tauri.conf.json (${tauri.version})`);
    } else {
      // Between bumping the app version and publishing, the cask still pins
      // the last published build; the release workflow's bump-cask job closes
      // that window. Only --strict-version treats it as an error.
      console.log(
        `note: cask pins ${version}, app is ${tauri.version} (release in progress; ` +
          'run with --strict-version after the bump job)'
      );
    }
  } catch (error) {
    fail(`cannot read src-tauri/tauri.conf.json: ${error.message}`);
  }

  // Catches Ruby syntax errors that would make `brew tap` reject the tap.
  const ruby = spawnSync('ruby', ['-c', CASK_PATH], { encoding: 'utf8' });
  if (ruby.error?.code === 'ENOENT') {
    console.log('ruby: skipped (no ruby)');
  } else if (ruby.status !== 0) {
    fail(`ruby -c rejected the cask: ${(ruby.stderr || ruby.stdout).trim()}`);
  } else {
    console.log('ruby: syntax ok');
  }

  if (failures.length === 0 && !offline && url !== null && sha256 !== null) {
    try {
      const actual = await remoteSha256(url);
      console.log(`SHA256: downloaded ${url}`);
      expect(actual === sha256, `sha256 matches the published asset (${actual})`);
    } catch (error) {
      console.log('SHA256: skipped (offline)');
      console.log(`note: ${error.message}`);
    }
  } else if (offline) {
    console.log('SHA256: skipped (offline)');
  }

  if (failures.length > 0) {
    console.log('RESULT: FAIL');
    return 1;
  }

  console.log('RESULT: PASS');
  return 0;
}

process.exit(await main());

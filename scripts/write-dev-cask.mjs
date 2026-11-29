#!/usr/bin/env node
// Pin Casks/whisper-dev.rb at one prerelease dev DMG.
//
// The stable channel uses scripts/bump-cask.mjs, which patches a file that
// already exists. The dev channel has no human in the loop: the dev-build
// workflow publishes a `dev-<run_number>` prerelease and then calls this with
// the version, the asset URL and the checksum. Because the workflow owns the
// whole lifecycle, this script also creates the cask from the template below
// when it is missing, so the channel cannot be broken by a deleted file.
//
// The three pinned lines are one fact (`version`, `url`, `sha256`), so they are
// rewritten together and validated before anything is written.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CASK = join(root, 'Casks', 'whisper-dev.rb');
const CASK_TOKEN = 'whisper-dev';

// Same semver shape bump-cask.mjs accepts: a Tauri version, optionally with a
// prerelease/build suffix, never a leading "v".
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?(?:\+[0-9A-Za-z.]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
// Deliberately structural instead of hardcoding the owner: it must be a
// versioned release download of the dev asset, never the `latest` alias and
// never the stable `Whisper.dmg`.
const URL_RE =
  /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/dev-[\w.-]+\/Whisper-dev\.dmg$/;

function usage() {
  return [
    'Usage: node scripts/write-dev-cask.mjs --version <x.y.z-dev.n> --url <asset url> --sha256 <hex>',
    '',
    'Rewrites version, url and sha256 in Casks/whisper-dev.rb, creating the',
    'cask from the built-in template if it does not exist. Safe to re-run:',
    'identical input produces an identical file.',
    '',
    'Options:',
    '  --version <semver>  Dev version, without a leading "v" (e.g. 0.3.5-dev.42)',
    '  --url <url>         https://github.com/.../releases/download/dev-<n>/Whisper-dev.dmg',
    '  --sha256 <hex>      Lowercase sha256 of that exact DMG',
    '  --cask <path>       Cask to rewrite (default: Casks/whisper-dev.rb)',
    '  -h, --help          Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { version: null, url: null, sha256: null, cask: DEFAULT_CASK, help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    const match = /^--(version|url|sha256|cask)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`unknown argument: ${arg}`);

    const value = match[2] ?? argv[(index += 1)];
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new Error(`--${match[1]} requires a value`);
    }
    options[match[1]] = value;
  }

  if (!options.help) {
    if (!options.version) throw new Error('--version is required');
    if (!options.url) throw new Error('--url is required');
    if (!options.sha256) throw new Error('--sha256 is required');

    if (!VERSION_RE.test(options.version)) {
      throw new Error(`invalid version "${options.version}" (expected semver, no leading "v")`);
    }
    if (!URL_RE.test(options.url)) {
      throw new Error(
        `invalid url "${options.url}" ` +
          '(expected https://github.com/<owner>/<repo>/releases/download/dev-<n>/Whisper-dev.dmg)'
      );
    }
    if (!SHA256_RE.test(options.sha256)) {
      throw new Error(`invalid sha256 "${options.sha256}" (expected 64 lowercase hex characters)`);
    }
  }

  return options;
}

function renderTemplate({ version, url, sha256 }) {
  return `# Dev-channel cask, owned by .github/workflows/dev-build.yml.
#
# Every successful dev build rewrites version, url and sha256 below (through
# scripts/write-dev-cask.mjs) and commits the result to main. Do not edit those
# three lines by hand; the values are placeholders until the first build.
#
# The app is the same bundle identifier as the stable cask, so both cannot be
# installed at once: see \`conflicts_with\` and the README's dev-channel section.
cask "${CASK_TOKEN}" do
  version "${version}"
  sha256 "${sha256}"

  url "${url}"
  name "Whisper"
  desc "Lightweight, Typora-like markdown editor with a smooth cursor (dev build)"
  homepage "https://github.com/Zombiegamer3434/markdownapp"

  livecheck do
    skip "Dev builds are published by hand from the dev-build workflow"
  end

  # Same identifier, same /Applications/Whisper.app: installing both would
  # overwrite one with the other and they would share preferences.
  conflicts_with cask: "whisper"

  depends_on macos: :big_sur

  app "Whisper.app"

  zap trash: [
    "~/Library/Application Support/com.markdownapp.whisper",
    "~/Library/Caches/com.markdownapp.whisper",
    "~/Library/Preferences/com.markdownapp.whisper.plist",
    "~/Library/WebKit/com.markdownapp.whisper",
  ]
end
`;
}

// Exactly one match per attribute: a silent zero-or-many replacement would
// publish a cask whose version, URL and checksum disagree.
function replaceAttribute(source, name, value, label) {
  const pattern = new RegExp(`^(\\s*${name}\\s+)"[^"]*"`, 'm');
  const matches = source.match(new RegExp(pattern.source, 'gm'));
  if (!matches) throw new Error(`${label} has no ${name} line`);
  if (matches.length > 1) throw new Error(`${label} has more than one ${name} line`);
  return source.replace(pattern, (_, prefix) => `${prefix}"${value}"`);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}`);
    console.error(usage());
    return 1;
  }

  if (options.help) {
    console.log(usage());
    return 0;
  }

  const caskPath = resolve(options.cask);
  const label = options.cask;

  let source = null;
  try {
    source = await readFile(caskPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`error: cannot read cask: ${error.message}`);
      return 1;
    }
  }

  const created = source === null;
  let updated;

  if (created) {
    updated = renderTemplate(options);
  } else {
    if (!source.includes(`cask "${CASK_TOKEN}" do`)) {
      console.error(`error: ${label} is not a \`cask "${CASK_TOKEN}" do\` block; refusing to rewrite it`);
      return 1;
    }

    try {
      updated = replaceAttribute(source, 'version', options.version, label);
      updated = replaceAttribute(updated, 'url', options.url, label);
      updated = replaceAttribute(updated, 'sha256', options.sha256, label);
    } catch (error) {
      console.error(`error: ${error.message}`);
      return 1;
    }
  }

  if (!updated.endsWith('\n')) updated += '\n';

  const changed = created || updated !== source;
  if (changed) {
    await mkdir(dirname(caskPath), { recursive: true });
    await writeFile(caskPath, updated, 'utf8');
  }

  console.log(`cask: ${caskPath}`);
  console.log(`version: ${options.version}`);
  console.log(`url: ${options.url}`);
  console.log(`sha256: ${options.sha256}`);
  console.log(`status: ${created ? 'created' : changed ? 'updated' : 'unchanged'}`);
  return 0;
}

process.exit(await main());

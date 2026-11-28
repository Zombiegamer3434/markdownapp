#!/usr/bin/env node
// Pin Casks/whisper.rb to one released DMG.
//
// The cask points at a versioned asset on purpose, so its `version`, `url` and
// `sha256` are three copies of the same fact. This script is the only writer:
// release automation runs it with the freshly built DMG and commits the result.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CASK = join(root, 'Casks', 'whisper.rb');
const RELEASE_BASE = 'https://github.com/Zombiegamer3434/markdownapp/releases/download';

// Tauri versions are plain semver; accept a pre-release/build suffix but never
// a leading "v", a path separator or shell metacharacters.
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?(?:\+[0-9A-Za-z.]+)?$/;

function usage() {
  return [
    'Usage: node scripts/bump-cask.mjs --version <x.y.z> --dmg <path/to/Whisper.dmg>',
    '',
    'Computes the DMG sha256 and rewrites version, url and sha256 in',
    'Casks/whisper.rb. Safe to re-run: identical input produces an identical file.',
    '',
    'Options:',
    '  --version <x.y.z>   Release version, without a leading "v"',
    '  --dmg <path>        The built Whisper.dmg to checksum',
    '  --cask <path>       Cask to rewrite (default: Casks/whisper.rb)',
    '  -h, --help          Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { version: null, dmg: null, cask: DEFAULT_CASK, help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    const match = /^--(version|dmg|cask)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`unknown argument: ${arg}`);

    const value = match[2] ?? argv[(index += 1)];
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new Error(`--${match[1]} requires a value`);
    }
    options[match[1]] = value;
  }

  if (!options.help) {
    if (!options.version) throw new Error('--version is required');
    if (!options.dmg) throw new Error('--dmg is required');
    if (!VERSION_RE.test(options.version)) {
      throw new Error(`invalid version "${options.version}" (expected x.y.z, no leading "v")`);
    }
  }

  return options;
}

async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Every attribute appears exactly once; a silent zero-or-many match would
// publish a cask whose checksum and URL disagree.
function replaceAttribute(source, name, value) {
  const pattern = new RegExp(`^(\\s*${name}\\s+)"[^"]*"`, 'm');
  const matches = source.match(new RegExp(pattern.source, 'gm'));
  if (!matches) throw new Error(`Casks/whisper.rb has no ${name} line`);
  if (matches.length > 1) throw new Error(`Casks/whisper.rb has more than one ${name} line`);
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
  const dmgPath = resolve(options.dmg);

  try {
    const info = await stat(dmgPath);
    if (!info.isFile()) throw new Error(`${options.dmg} is not a file`);
    if (info.size === 0) throw new Error(`${options.dmg} is empty`);
  } catch (error) {
    console.error(`error: cannot read DMG: ${error.message}`);
    return 1;
  }

  let source;
  try {
    source = await readFile(caskPath, 'utf8');
  } catch (error) {
    console.error(`error: cannot read cask: ${error.message}`);
    return 1;
  }

  const sha256 = await sha256File(dmgPath);
  const url = `${RELEASE_BASE}/v${options.version}/Whisper.dmg`;

  let updated;
  try {
    updated = replaceAttribute(source, 'version', options.version);
    updated = replaceAttribute(updated, 'url', url);
    updated = replaceAttribute(updated, 'sha256', sha256);
  } catch (error) {
    console.error(`error: ${error.message}`);
    return 1;
  }

  if (!updated.endsWith('\n')) updated += '\n';

  const changed = updated !== source;
  if (changed) await writeFile(caskPath, updated, 'utf8');

  console.log(`cask: ${caskPath}`);
  console.log(`version: ${options.version}`);
  console.log(`url: ${url}`);
  console.log(`sha256: ${sha256}`);
  console.log(`status: ${changed ? 'updated' : 'unchanged'}`);
  return 0;
}

process.exit(await main());

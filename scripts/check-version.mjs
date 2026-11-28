#!/usr/bin/env node
// Assert that the version in package.json, src-tauri/tauri.conf.json and
// src-tauri/Cargo.toml agree, and optionally that a release tag matches.
// A mismatched tag used to be able to publish a DMG labelled with the old
// version, so CI/release both run this before building.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readJsonVersion(file) {
  const json = JSON.parse(readFileSync(join(root, file), 'utf8'));
  if (typeof json.version !== 'string' || json.version.trim() === '') {
    throw new Error(`${file} has no version`);
  }
  return json.version.trim();
}

function readCargoVersion(file) {
  const toml = readFileSync(join(root, file), 'utf8');
  // Restrict the search to the [package] table so a [workspace] or
  // [dependencies] version can never be mistaken for the app version.
  const pkg = toml.match(/^\[package\][^\[]*?^version\s*=\s*"([^"]+)"/m);
  if (!pkg) {
    throw new Error(`${file} has no [package] version`);
  }
  return pkg[1].trim();
}

function parseTagArg(argv) {
  const index = argv.indexOf('--tag');
  if (index === -1) return null;
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error('--tag requires a value, e.g. --tag v0.3.2');
  }
  return value;
}

function tagFromEnv() {
  if (process.env.GITHUB_REF_TYPE !== 'tag') return null;
  const ref = process.env.GITHUB_REF_NAME || process.env.GITHUB_REF;
  if (!ref) throw new Error('GITHUB_REF_TYPE=tag but GITHUB_REF_NAME/GITHUB_REF is unset');
  return ref;
}

function normalizeTag(tag) {
  return tag.replace(/^refs\/tags\//, '').replace(/^v/, '');
}

function main() {
  const failures = [];
  let tag = null;

  try {
    tag = parseTagArg(process.argv.slice(2)) ?? tagFromEnv();
  } catch (error) {
    failures.push(error.message);
  }

  const versions = {};
  const readers = [
    ['package.json', () => readJsonVersion('package.json')],
    ['src-tauri/tauri.conf.json', () => readJsonVersion('src-tauri/tauri.conf.json')],
    ['src-tauri/Cargo.toml', () => readCargoVersion('src-tauri/Cargo.toml')]
  ];

  for (const [label, read] of readers) {
    try {
      versions[label] = read();
    } catch (error) {
      failures.push(error.message);
    }
  }

  const values = Object.values(versions);
  const version = values[0];
  for (const [label, value] of Object.entries(versions)) {
    console.log(`${label}: ${value}`);
  }

  if (values.length === readers.length && values.some((value) => value !== version)) {
    failures.push(`version mismatch: ${values.join(' / ')}`);
  }

  if (tag !== null && version !== undefined) {
    console.log(`tag: ${tag}`);
    if (normalizeTag(tag) !== version) {
      failures.push(`tag ${tag} does not match version ${version}`);
    }
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error(`error: ${failure}`);
    console.log('RESULT: FAIL');
    return 1;
  }

  console.log(`version: ${version}`);
  console.log('RESULT: PASS');
  return 0;
}

process.exit(main());

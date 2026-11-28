// Static consistency check for the native macOS menu bar.
//
// Native menus cannot be clicked in a headless browser, so this script compares
// the three places the menu lifecycle lives:
//   1. src-tauri/src/menu.rs  — item ids, forwarding arms, accelerators, order
//   2. src/App.svelte         — the `menu-*` events the shell listens for
//
// It fails on orphan menu items, orphan listeners, duplicate accelerators, a
// missing app menu, and the `Plus` accelerator muda cannot parse.
// Run: node scripts/verify-menu.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const menuSource = readFileSync(join(root, 'src-tauri/src/menu.rs'), 'utf8');
const appSource = readFileSync(join(root, 'src/App.svelte'), 'utf8');

const failures = [];

function check(name, ok, detail = '') {
  if (ok) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(detail ? `${name}: ${detail}` : name);
  }
}

function unique(list) {
  return [...new Set(list)];
}

// ---- 1. Menu ids ↔ forwarding arms ------------------------------------------
// `with_id(app, "id", …)` — every custom item gets a stable id.
const menuIds = [...menuSource.matchAll(/with_id\(\s*app\s*,\s*"([^"]+)"/g)].map(
  (match) => match[1]
);
const duplicateIds = menuIds.filter((id, i) => menuIds.indexOf(id) !== i);
check('custom menu ids are unique', duplicateIds.length === 0, duplicateIds.join(', '));

// `"id" => Some("menu-…")` — every custom item forwards an event.
const forwardedIds = [
  ...menuSource.matchAll(/"([^"]+)"\s*=>\s*Some\("(menu-[^"]+)"\)/g)
];
const armIds = forwardedIds.map((match) => match[1]);
const forwardedEvents = forwardedIds.map((match) => match[2]);

const idSet = new Set(menuIds);
const armSet = new Set(armIds);
const missingArms = [...idSet].filter((id) => !armSet.has(id));
const orphanArms = [...armSet].filter((id) => !idSet.has(id));

check('every custom menu id has a forwarding arm', missingArms.length === 0, missingArms.join(', '));
check('every forwarding arm belongs to a custom menu id', orphanArms.length === 0, orphanArms.join(', '));

const duplicateArms = armIds.filter((id, i) => armIds.indexOf(id) !== i);
check('forwarding arms are unique', duplicateArms.length === 0, duplicateArms.join(', '));
check(
  'forwarded event names are unique',
  unique(forwardedEvents).length === forwardedEvents.length
);

// ---- 2. Forwarded events ↔ App.svelte listeners -----------------------------
// Matches both `['menu-x', 'action']` entries and `onMenuEvent('menu-x', …)`.
const boundEvents = unique(
  [...appSource.matchAll(/['"](menu-[a-z0-9-]+)['"]/g)].map((match) => match[1])
);
const forwardedSet = new Set(forwardedEvents);
const missingBindings = forwardedEvents.filter((event) => !boundEvents.includes(event));
const orphanBindings = boundEvents.filter((event) => !forwardedSet.has(event));

check(
  'every forwarded menu event has an App.svelte binding',
  missingBindings.length === 0,
  missingBindings.join(', ')
);
check(
  'every App.svelte menu binding corresponds to a forwarded event',
  orphanBindings.length === 0,
  orphanBindings.join(', ')
);

// ---- 3. Accelerators --------------------------------------------------------
const accelerators = [
  ...menuSource.matchAll(/Some\("(CmdOrCtrl\+[^"]+)"\)/g)
].map((match) => match[1]);

check(
  'no accelerator uses the unsupported "Plus" key',
  !accelerators.some((accelerator) => /plus/i.test(accelerator)),
  accelerators.filter((accelerator) => /plus/i.test(accelerator)).join(', ')
);

// Paragraph (Cmd+Opt+0) and Actual Size (Cmd+0) are the one documented pair
// whose chords are easy to confuse; they must still be distinct.
const documented = new Set(['CmdOrCtrl+0', 'CmdOrCtrl+Alt+0']);
const counts = new Map();
for (const accelerator of accelerators) {
  counts.set(accelerator, (counts.get(accelerator) ?? 0) + 1);
}
const duplicates = [...counts].filter(([, count]) => count > 1).map(([key]) => key);
const unexpectedDuplicates = duplicates.filter((key) => !documented.has(key));
check(
  'accelerators are unique (documented Paragraph/Actual Size exception)',
  unexpectedDuplicates.length === 0,
  unexpectedDuplicates.join(', ')
);
check('Actual Size keeps Cmd+0', counts.get('CmdOrCtrl+0') === 1);
check('Paragraph uses Cmd+Opt+0', counts.get('CmdOrCtrl+Alt+0') === 1);

// ---- 4. App menu + structure ------------------------------------------------
const submenuMatches = [...menuSource.matchAll(/Submenu::with_items\(\s*app\s*,\s*"([^"]+)"/g)];
const submenuTitles = submenuMatches.map((match) => match[1]);
const expectedOrder = ['Whisper', 'File', 'Edit', 'Format', 'View', 'Window', 'Help'];

check('the first submenu is Whisper', submenuTitles[0] === 'Whisper', submenuTitles[0] ?? 'none');
check(
  'top-level menu order is Whisper / File / Edit / Format / View / Window / Help',
  submenuTitles.join(' / ') === expectedOrder.join(' / '),
  submenuTitles.join(' / ')
);

const firstIndex = submenuMatches[0]?.index ?? -1;
const firstBlock = menuSource.slice(firstIndex, submenuMatches[1]?.index ?? menuSource.length);
check('the app menu contains the custom quit id', /with_id\(\s*app\s*,\s*"quit"/.test(firstBlock));

const fileBlock = menuSource.slice(
  submenuMatches[1]?.index ?? menuSource.length,
  submenuMatches[2]?.index ?? menuSource.length
);
check('File does not duplicate Quit', !/with_id\(\s*app\s*,\s*"quit"/.test(fileBlock));

check('Settings lives in the app menu', /"settings"/.test(firstBlock));

// ---- Result -----------------------------------------------------------------
if (failures.length > 0) {
  console.log('failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
}
const pass = failures.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

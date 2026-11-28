// Headless regression check for the in-app update dialog and the Homebrew route.
//
// The Playwright page runs in browser dev (no Tauri), so the shell exposes DEV
// seams on window.__whisperTabs: the release feed, the Homebrew status and the
// detached upgrade are all stubbed here. Nothing in this script touches the
// network or spawns brew.
//
// Run: npm run dev  (in another shell)  then: node scripts/verify-update.mjs
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const APP_URL = process.env.APP_URL ?? 'http://localhost:1420';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const CURRENT = pkg.version;
const parts = CURRENT.split('.').map((part) => Number.parseInt(part, 10) || 0);
const NEWER = `${parts[0]}.${parts[1]}.${(parts[2] ?? 0) + 1}`;
const RELEASE_URL = 'https://github.com/Zombiegamer3434/markdownapp/releases/tag/v9.9.9';
const NOTES = 'Fixes the caret blink and adds tab animations.';
const BREW_INSTALLED = { brew: '/opt/homebrew/bin/brew', caskInstalled: true };
const CASK_MISSING = { brew: '/opt/homebrew/bin/brew', caskInstalled: false };
const BREW_MISSING = { brew: null, caskInstalled: false };

const browser = await chromium.launch();
const errors = [];
const failures = [];

const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(
      `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

async function waitForEditor() {
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForTimeout(150);
}

/** Load the dialog with the given seams already stubbed. */
async function openDialog({ version = NEWER, notes = NOTES, brew = BREW_INSTALLED } = {}) {
  await page.evaluate(
    async ({ version, notes, brew, url }) => {
      const api = window.__whisperTabs;
      if (!api) throw new Error('__whisperTabs test API missing');
      api.setUpdateResult({ version, url, notes });
      api.setBrewStatus(brew);
      await api.checkUpdates();
    },
    { version, notes, brew, url: RELEASE_URL }
  );
  await page.waitForSelector('.update-panel', { timeout: 5000 });
  // Let the 180ms entry settle before reading or clicking inside it.
  await page.waitForTimeout(220);
}

async function closeDialog() {
  await page.click('#update-later');
  await page.waitForSelector('.update-panel', { state: 'detached', timeout: 5000 });
  await page.waitForTimeout(120);
}

async function sampleDialogOpen({ version = NEWER, brew = BREW_INSTALLED } = {}) {
  await page.evaluate(
    ({ version, brew, url, notes }) => {
      window.__updateMotion = { samples: [], done: false };
      const start = performance.now();
      const tick = () => {
        const panel = document.querySelector('.update-panel');
        if (panel) {
          const cs = getComputedStyle(panel);
          window.__updateMotion.samples.push({
            opacity: Number.parseFloat(cs.opacity),
            transform: cs.transform
          });
        }
        if (performance.now() - start < 700) requestAnimationFrame(tick);
        else window.__updateMotion.done = true;
      };
      requestAnimationFrame(tick);

      const api = window.__whisperTabs;
      api.setUpdateResult({ version, url, notes });
      api.setBrewStatus(brew);
      void api.checkUpdates();
    },
    { version, brew, url: RELEASE_URL, notes: NOTES }
  );
  await page.waitForSelector('.update-panel', { timeout: 5000 });
  await page.waitForFunction(() => window.__updateMotion.done, null, { timeout: 5000 });
  return page.evaluate(() => window.__updateMotion.samples);
}

await page.goto(APP_URL, { waitUntil: 'networkidle' });
await waitForEditor();

/* ---- 1. isNewer unit cases ---- */
const comparisons = await page.evaluate(() => {
  const { isNewer } = window.__whisperTabs;
  return {
    patch: isNewer('0.3.3', '0.3.4'),
    minor: isNewer('0.3.9', '0.4.0'),
    major: isNewer('0.9.9', '1.0.0'),
    equal: isNewer('0.3.3', '0.3.3'),
    older: isNewer('0.3.4', '0.3.3'),
    prefix: isNewer('0.3.3', 'v0.3.4'),
    prerelease: isNewer('0.3.3', '0.4.0-beta.1')
  };
});
check('0.3.3 < 0.3.4', comparisons.patch, true);
check('0.4.0 > 0.3.9', comparisons.minor, true);
check('1.0.0 > 0.9.9', comparisons.major, true);
check('equal versions are not newer', comparisons.equal, false);
check('older latest is not newer', comparisons.older, false);
check('a leading v is ignored', comparisons.prefix, true);
check('prerelease tags compare on their numeric core', comparisons.prerelease, true);

/* ---- 2. A newer release opens the dialog with both versions ---- */
const openMotion = await sampleDialogOpen();
check('dialog fades in', openMotion.some((s) => s.opacity < 0.99), true);
check('dialog scales in', openMotion.some((s) => s.transform !== 'none'), true);

check(
  'dialog shows the current version',
  (await page.textContent('#update-current'))?.trim(),
  `Whisper ${CURRENT}`
);
check(
  'dialog shows the latest version',
  (await page.textContent('#update-latest'))?.trim(),
  NEWER
);
check(
  'dialog shows the release notes excerpt',
  ((await page.textContent('#update-notes')) ?? '').includes('caret blink'),
  true
);
check(
  'cask install enables Update with Homebrew',
  await page.isEnabled('#update-now'),
  true
);
check(
  'the up-to-date line is hidden when an update exists',
  (await page.locator('#update-uptodate').count()) === 0,
  true
);

// Release page opens through the shell's external-URL path.
await page.evaluate(() => {
  window.__openedUrl = null;
  window.open = (url) => {
    window.__openedUrl = String(url);
    return null;
  };
});
await page.click('#update-release');
check(
  'Open Release Page opens the release URL',
  await page.evaluate(() => window.__openedUrl),
  RELEASE_URL
);

await closeDialog();
check(
  'Later closes the dialog',
  (await page.locator('.update-panel').count()) === 0,
  true
);
const focusBack = await page.evaluate(
  () => !!document.activeElement?.closest?.('.cm-editor')
);
check('focus returns to the editor after Later', focusBack, true);

/* ---- 3. Upgrade calls the seam and shows progress ---- */
await page.evaluate(() => {
  window.__upgradeCalls = 0;
  window.__whisperTabs.setUpgrade(async () => {
    window.__upgradeCalls += 1;
  });
});
await openDialog();
await page.click('#update-now');
await page.waitForSelector('#update-progress', { timeout: 5000 });
check(
  'Update with Homebrew calls the upgrade seam once',
  await page.evaluate(() => window.__upgradeCalls),
  1
);
check(
  'the dialog reports that the update is running',
  ((await page.textContent('#update-progress')) ?? '').includes('Updating'),
  true
);
check(
  'the upgrade seam is never the real brew call in tests',
  await page.evaluate(() => window.__whisperTabs.updateState().upgrading),
  true
);

// The dialog intentionally stays open in browser dev (there is no app to quit).
await page.reload({ waitUntil: 'networkidle' });
await waitForEditor();

/* ---- 4. Homebrew present but the cask is not installed ---- */
await openDialog({ brew: CASK_MISSING });
check(
  'a non-cask install disables Update with Homebrew',
  await page.isDisabled('#update-now'),
  true
);
check(
  'a non-cask install explains the limitation',
  ((await page.textContent('#update-install-hint')) ?? '').includes('cask install'),
  true
);
check(
  'the install command is offered',
  ((await page.textContent('#update-install-command')) ?? '').includes(
    'brew install --cask Zombiegamer3434/markdownapp/whisper'
  ),
  true
);
check(
  'Copy install command is offered',
  await page.isEnabled('#update-copy-install'),
  true
);
await closeDialog();

/* ---- 5. Homebrew missing ---- */
await openDialog({ brew: BREW_MISSING });
check(
  'missing Homebrew disables Update with Homebrew',
  await page.isDisabled('#update-now'),
  true
);
check(
  'missing Homebrew still offers the install command',
  ((await page.textContent('#update-install-command')) ?? '').includes('brew tap'),
  true
);
await closeDialog();

/* ---- 6. Up to date ---- */
await openDialog({ version: CURRENT, brew: BREW_INSTALLED });
check(
  'an up-to-date dialog says so',
  (await page.textContent('#update-uptodate'))?.trim(),
  "You're on the latest version."
);
check(
  'an up-to-date dialog disables Update with Homebrew',
  await page.isDisabled('#update-now'),
  true
);
await closeDialog();

/* ---- 7. Reduced motion: the dialog appears with no animation ---- */
await page.emulateMedia({ reducedMotion: 'reduce' });
const reducedMotion = await sampleDialogOpen();
check(
  'reduced motion shows the dialog fully opaque from the first frame',
  reducedMotion.length > 0 && reducedMotion.every((s) => s.opacity === 1),
  true
);
const reducedDurations = await page.evaluate(() => {
  const panel = document.querySelector('.update-panel');
  return panel
    ? panel.getAnimations().map((animation) => animation.effect.getComputedTiming().duration)
    : [];
});
check(
  'reduced motion leaves no non-zero dialog animation',
  reducedDurations.every((duration) => duration === 0),
  true
);
await page.click('#update-later');
await page.waitForSelector('.update-panel', { state: 'detached', timeout: 5000 });
await page.emulateMedia({ reducedMotion: 'no-preference' });

/* ---- 8. No errors ---- */
check('no page or console errors', errors.length, 0);

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

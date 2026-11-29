// Shared Playwright harness for the headless verify-*.mjs suites.
//
// Every suite used to repeat the same launch/goto/error-collection/check/finish
// block. This module is the one place for that plumbing; suites still own their
// fixtures and assertions, so a failure message stays specific to its feature.
//
// CodeMirror only renders the lines that intersect the visible editor area, and
// that area depends on the OS/browser font metrics. A suite must therefore
// never assume a whole fixture is in the DOM: read the document from the store
// (`editorText`) and scroll a target line into view before inspecting its
// decoration. `scrollToLine`/`scrollToEnd` do the scrolling without moving the
// caret, so the active line stays raw while preview rows stay rendered.
//
// Usage:
//   import { start, loadDoc, finish } from './lib/harness.mjs';
//   const { page, errors, failures, check, fail } = await start();
//   await loadDoc(page, 'fixture.md', content);
//   process.exit(finish({ errors, failures }));
import { chromium } from 'playwright';

/** App URL used by `npm run dev`; `verify-all.mjs` overrides it with APP_URL. */
export const APP_URL = process.env.APP_URL ?? 'http://localhost:1420';

/** True when the suites run on macOS, where CodeMirror's `Mod` is Cmd. */
export const IS_MAC = process.platform === 'darwin';

/**
 * CodeMirror's `Mod` modifier for the host OS. Bare `Control+…` shortcuts are
 * not the editor bindings on macOS (Cmd is), and Ctrl+left-click is a
 * secondary click there, so suites must not hard-code Control.
 */
export const MOD = IS_MAC ? 'Meta' : 'Control';

/**
 * Sane default for the browser suites. Big enough for typical fixtures on
 * Linux, but no suite may depend on a fixture fitting: use the scroll helpers.
 */
export const DEFAULT_VIEWPORT = { width: 1200, height: 900 };

/**
 * Optional override for reproducing short-window (macOS) behaviour:
 * `VERIFY_VIEWPORT=1200x700 node scripts/verify-inline.mjs`.
 * It intentionally beats a suite's own `viewport` so one env var can shrink the
 * whole run.
 */
function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

const ENV_VIEWPORT = parseViewport(process.env.VERIFY_VIEWPORT);

/**
 * Launch Chromium, open a page, collect page/console errors and return the
 * `check`/`fail` helpers every suite uses.
 *
 * `goto: false` skips navigation for suites that need to install seams first.
 * Passing an existing `browser` reuses it (multi-page suites such as the cursor
 * check still share one process).
 */
export async function start({
  viewport = DEFAULT_VIEWPORT,
  url = APP_URL,
  colorScheme,
  browser,
  errors = [],
  failures = [],
  goto = true
} = {}) {
  const activeBrowser = browser ?? (await chromium.launch());
  const page = await activeBrowser.newPage({
    viewport: ENV_VIEWPORT ?? viewport,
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
 *
 * Load guard: every migrated suite reads document-level expectations from the
 * store, so a fixture that did not reach the editor must fail here (with the
 * fixture name) instead of surfacing later as a mysterious missing line.
 */
export async function loadDoc(page, name, content) {
  await page.evaluate(
    async ({ docName, docText }) => {
      if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
      await window.__whisperTabs.openDoc(docName, docText);
    },
    { docName: name, docText: content }
  );

  const actual = await page.evaluate(() => window.__whisperTabs.editorText());
  if (actual !== content) {
    throw new Error(
      `loadDoc(${name}): editor text does not match the fixture\n` +
        `expected: ${JSON.stringify(content)}\n` +
        `actual:   ${JSON.stringify(actual)}`
    );
  }
}

/** Text of the active document, straight from the editor (not the viewport). */
export function editorText(page) {
  return page.evaluate(() => window.__whisperTabs.editorText());
}

/** Active document split into source lines, from the store, never the DOM. */
export async function docLines(page) {
  return (await editorText(page)).split('\n');
}

/**
 * Wait until the target line is rendered, inside the editor's visible area and
 * the scroll position has stopped changing. CodeMirror's virtualised heights
 * can settle a frame or two after a programmatic scroll; reading a rect before
 * that produced clicks on the neighbouring row.
 */
async function waitForSourceLine(page, lineNumber, timeout = 4000) {
  const deadline = Date.now() + timeout;
  let previous = null;
  while (Date.now() < deadline) {
    const state = await page.evaluate((n) => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      if (!view || n < 1 || n > view.state.doc.lines) return null;
      const target = view.state.doc.line(n);
      const line = [...document.querySelectorAll('.cm-line')].find((el) => {
        let pos;
        try {
          pos = view.posAtDOM(el, 0);
        } catch {
          return false;
        }
        return pos >= target.from && pos <= target.to;
      });
      const wrap = document.querySelector('.editor-wrap');
      const scroller = document.querySelector('.cm-scroller');
      if (!line || !wrap || !scroller) return null;
      const rect = line.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      return {
        top: rect.top,
        visible: rect.bottom > wrapRect.top && rect.top < wrapRect.bottom,
        wrap: wrap.scrollTop,
        scroller: scroller.scrollTop
      };
    }, lineNumber);

    if (
      state?.visible &&
      previous &&
      state.wrap === previous.wrap &&
      state.scroller === previous.scroller &&
      Math.abs(state.top - previous.top) < 0.5
    ) {
      return;
    }
    previous = state;
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
  }
  // Fall through rather than throwing: the caller's assertion should report the
  // real mismatch, not a timeout from this settle loop.
}

/**
 * Scroll source line `lineNumber` (1-based) into view without moving the caret,
 * then wait for it to exist in the DOM. Returns `{ line, text }`.
 */
export async function scrollToLineNumber(page, lineNumber) {
  const found = await page.evaluate((n) => {
    const content = document.querySelector('.cm-content');
    const view =
      content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
    if (!view) throw new Error('editor view not found');
    if (n < 1 || n > view.state.doc.lines) return null;
    const line = view.state.doc.line(n);
    view.dispatch({
      effects: view.constructor.scrollIntoView(line.from, { y: 'center' })
    });
    return { line: line.number, text: line.text };
  }, lineNumber);

  if (!found) {
    throw new Error(`scrollToLineNumber(${lineNumber}): out of range`);
  }
  await waitForSourceLine(page, found.line);
  return found;
}

/**
 * Scroll a source line into view without moving the caret, then wait for it to
 * exist in the DOM. Returns `{ line, text }` (1-based index, source text).
 *
 * `needle` matches by substring by default; `occurrence` picks the nth match
 * (0-based) when a fixture repeats a line. Throws when nothing matches so a
 * typo cannot silently assert against an empty viewport.
 */
export async function scrollToLine(
  page,
  needle,
  { occurrence = 0, exact = false } = {}
) {
  const found = await page.evaluate(
    ({ needle: text, occurrence: nth, exact: isExact }) => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      if (!view) throw new Error('editor view not found');
      const matches = [];
      for (let n = 1; n <= view.state.doc.lines; n++) {
        const line = view.state.doc.line(n);
        const hit = isExact ? line.text === text : line.text.includes(text);
        if (hit) matches.push({ line: n, text: line.text, from: line.from });
      }
      const match = matches[nth];
      if (!match) return null;
      view.dispatch({
        effects: view.constructor.scrollIntoView(match.from, { y: 'center' })
      });
      return { line: match.line, text: match.text };
    },
    { needle, occurrence, exact }
  );

  if (!found) {
    throw new Error(
      `scrollToLine(${JSON.stringify(needle)}): no source line matches`
    );
  }
  await waitForSourceLine(page, found.line);
  return found;
}

/**
 * Scroll the very end of the document into view (no selection change) and wait
 * for the last line to be rendered. This is the fixture-height guard: a fixture
 * taller than the viewport must still produce its last line.
 */
export async function scrollToEnd(page) {
  const last = await page.evaluate(() => {
    const content = document.querySelector('.cm-content');
    const view =
      content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
    if (!view) throw new Error('editor view not found');
    const line = view.state.doc.line(view.state.doc.lines);
    view.dispatch({ effects: view.constructor.scrollIntoView(line.to, { y: 'end' }) });
    return { line: line.number, text: line.text };
  });
  await waitForSourceLine(page, last.line);
  return last;
}

/**
 * Move the caret to the end (the suites' way of parking it off preview rows)
 * and wait until CodeMirror reports that line as active. Replaces the fixed
 * 300ms sleeps that raced a slow first render.
 */
export async function focusEnd(page) {
  await page.click('.cm-content');
  await page.keyboard.press(`${MOD}+End`);
  const last = (await docLines(page)).at(-1) ?? '';
  await page.waitForFunction(
    (text) =>
      (document.querySelector('.cm-line.cm-activeLine')?.textContent ?? '') === text,
    last,
    { timeout: 5000 }
  );
  return last;
}

/**
 * Read every source line's rendered form by scrolling a window through the
 * document. The result is indexed by 1-based source line and contains
 * `{ line, text, cls, marks }`, where `marks` lists descendant elements that
 * carry a `ty-*` class. Lines that never render keep `text: null`.
 *
 * This replaces "make the viewport tall enough that everything is in the DOM":
 * the same assertions work at 700px, 900px or any font metric, and the caret is
 * never moved, so preview decorations stay live.
 */
export async function renderedDoc(page) {
  const total = await page.evaluate(() => {
    const content = document.querySelector('.cm-content');
    const view =
      content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
    if (!view) throw new Error('editor view not found');
    return view.state.doc.lines;
  });

  const rows = new Map();
  for (let n = 1; n <= total; n++) {
    if (rows.has(n)) continue;
    await scrollToLineNumber(page, n);
    const batch = await page.evaluate(() => {
      const content = document.querySelector('.cm-content');
      const view =
        content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
      if (!view) throw new Error('editor view not found');
      const out = [];
      for (const el of document.querySelectorAll('.cm-line')) {
        let pos;
        try {
          pos = view.posAtDOM(el, 0);
        } catch {
          continue;
        }
        const line = view.state.doc.lineAt(pos);
        out.push({
          line: line.number,
          text: el.textContent ?? '',
          cls: el.className.replace('cm-line', '').trim(),
          marks: [...el.querySelectorAll('[class*="ty-"]')].map((node) => ({
            cls: String(node.className),
            text: node.textContent ?? ''
          }))
        });
      }
      return out;
    });
    for (const row of batch) {
      if (!rows.has(row.line)) rows.set(row.line, row);
    }
  }

  return Array.from({ length: total }, (_, i) =>
    rows.get(i + 1) ?? { line: i + 1, text: null, cls: '', marks: [] }
  );
}

/**
 * Wait until at least `count` `.cm-line` rows are in the DOM. Used by fixtures
 * whose geometry is measured as a block (a small list/table that must fit).
 */
export async function waitForRenderedCount(page, count, timeout = 3000) {
  await page.waitForFunction(
    (n) => document.querySelectorAll('.cm-line').length >= n,
    count,
    { timeout }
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

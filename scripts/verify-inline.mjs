// Headless regression check for inline preview rendering that is easy to break:
// link labels (the URL must never leak), quote markers, and images.
// Run: npm run dev  (in another shell)  then: node scripts/verify-inline.mjs
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://localhost:1420';
const browser = await chromium.launch();

const errors = [];
const failures = [];

// Tall enough that the whole fixture stays in CodeMirror's viewport; otherwise
// virtualisation drops the top lines and `querySelectorAll('.cm-line')` misses
// assertions instead of failing them honestly.
const page = await browser.newPage({ viewport: { width: 1100, height: 1800 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.cm-content', { timeout: 15000 });

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(
      `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

// Load through the tab test API: typing would let markdown's
// insertNewlineContinueMarkup rewrite the document (it continues `- ` items).
const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const content = [
  '# Sample heading',
  '',
  'A [label](https://example.com/page) and a [second](https://b.test).',
  '',
  'my_file_name.md and 2 * 3 * 4 and a lone * star',
  '',
  'Markers *italic*, **bold** and ~~struck~~ must pair.',
  '',
  'Strict _one_ and __two__ pair too.',
  '',
  'Code `[a](https://code.test)` wins.',
  '',
  'Double ``code`` span and inner ``a ` b`` tick.',
  '',
  'A [wiki](https://example.com/Foo_(bar)) link.',
  '',
  '![angle](<' + PIXEL + '>) image.',
  '',
  '# Closing hashes #',
  '',
  '> quoted line',
  '',
  '>> nested quote',
  '',
  '> - item',
  '',
  'Setext paragraph',
  '---',
  '',
  '![alt text](./missing.png)',
  '',
  'Nested __bold *italic*__ text.',
  '',
  'Nested *a **b** c* text.',
  '',
  'Nested **__both__** text.',
  '',
  'Nested ___triple___ text.',
  '',
  'Literal __bold__s stays raw.',
  '',
  'Literal x__bold__ stays raw.',
  '',
  'Literal a__b__c stays raw.',
  '',
  'Literal __ bold __ stays raw.',
  '',
  'Literal my_file_name.md stays raw.',
  '',
  'Literal 2 * 3 * 4 stays raw.',
  '',
  'tail'
].join('\n');

await page.evaluate(async (c) => {
  if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
  await window.__whisperTabs.openDoc('inline.md', c);
}, content);
await page.waitForTimeout(400);

// Park the caret on the final line so every line above is preview state.
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.waitForTimeout(300);

const lines = await page.evaluate(() =>
  [...document.querySelectorAll('.cm-line')].map((l) => ({
    cls: l.className.replace('cm-line', '').trim(),
    text: l.textContent
  }))
);

const linkLine = lines.find((l) => l.text.includes('label'));
check(
  'link keeps its label and hides the URL',
  linkLine?.text,
  'A label and a second.'
);
if (linkLine?.text.includes('https://')) {
  failures.push('link URL leaked into the preview');
}

// Literal markers in prose must survive untouched: this was a real bug where
// every `_`/`*` was hidden, so `my_file_name.md` rendered as `myfilename.md`.
const literalLine = lines.find((l) => l.text.includes('my_file_name'));
check(
  'literal underscores and asterisks survive',
  literalLine?.text,
  'my_file_name.md and 2 * 3 * 4 and a lone * star'
);

const emphasisLine = lines.find((l) => l.text.includes('must pair'));
check('paired markers hide but keep their text', emphasisLine?.text, 'Markers italic, bold and struck must pair.');

const strike = await page.evaluate(() => {
  const el = document.querySelector('.ty-strike');
  if (!el) return null;
  return { text: el.textContent, decoration: getComputedStyle(el).textDecorationLine };
});
check('strikethrough renders with a line', strike?.text, 'struck');
check('strikethrough has line-through', strike?.decoration, 'line-through');

// Underscore emphasis is the case the old pairing test missed entirely.
const underscoreLine = lines.find((l) => l.text.includes('pair too'));
check('underscore emphasis pairs', underscoreLine?.text, 'Strict one and two pair too.');

// Nested emphasis: every delimiter pair hides, not just the innermost one.
// Checking the whole pair range against earlier claims used to let the inner
// pair veto the outer pair, leaving `__bold italic__` or `_triple_`.
const nestedCases = [
  { source: '__bold *italic*__', text: 'Nested bold italic text.' },
  { source: '*a **b** c*', text: 'Nested a b c text.' },
  { source: '**__both__**', text: 'Nested both text.' },
  { source: '___triple___', text: 'Nested triple text.' }
];
for (const c of nestedCases) {
  const line = lines.find((l) => l.text === c.text);
  check(`nested emphasis hides all markers: ${c.source}`, line?.text, c.text);
  if (!line || /[*_]/.test(line.text)) {
    failures.push(
      `delimiter survived in ${c.source}: ${JSON.stringify(line?.text)}`
    );
  }
}

// The flanking rules that keep prose literal must not regress while nesting.
const literalCases = [
  { needle: 'Literal __bold__s', text: 'Literal __bold__s stays raw.' },
  { needle: 'Literal x__bold__', text: 'Literal x__bold__ stays raw.' },
  { needle: 'Literal a__b__c', text: 'Literal a__b__c stays raw.' },
  { needle: 'Literal __ bold __', text: 'Literal __ bold __ stays raw.' },
  {
    needle: 'Literal my_file_name.md',
    text: 'Literal my_file_name.md stays raw.'
  },
  { needle: 'Literal 2 * 3 * 4', text: 'Literal 2 * 3 * 4 stays raw.' }
];
for (const c of literalCases) {
  const line = lines.find((l) => l.text.includes(c.needle));
  check(`literal markers stay raw: ${c.text}`, line?.text, c.text);
}

// A backtick span outranks a link, so this must not become a link.
const codeLine = lines.find((l) => l.text.includes('wins'));
check(
  'code spans beat links',
  codeLine?.text,
  'Code [a](https://code.test) wins.'
);
const codeLineHasLink = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find((l) =>
    (l.textContent ?? '').includes('wins')
  );
  return line ? line.querySelectorAll('.ty-link').length : -1;
});
check('code span is not clickable', codeLineHasLink, 0);

// ATX closing hashes are syntax, not content.
const closingHeading = lines.find((l) => (l.text ?? '').includes('Closing'));
check('closing hashes are hidden', closingHeading?.text, 'Closing hashes');

// Double-backtick code spans: hide the whole delimiter run, not one tick, and
// allow shorter backtick runs inside the content.
const doubleCodeLine = lines.find((l) => l.text.includes('Double'));
check(
  'double-backtick span renders its content',
  doubleCodeLine?.text,
  'Double code span and inner a ` b tick.'
);

// Link destinations with one balanced paren pair must not leak a trailing `)`.
const wikiLine = lines.find((l) => l.text.includes('wiki'));
check('link with parentheses in the URL keeps only its label', wikiLine?.text, 'A wiki link.');
if (wikiLine?.text.includes('https://') || wikiLine?.text.includes(')')) {
  failures.push(`paren URL leaked into the preview: ${wikiLine?.text}`);
}

// Chosen behaviour: `---` directly under a paragraph is treated as a
// thematic break, not a setext H2 (see blocks/hr.ts). Pinned so nobody
// "fixes" the rule without a product decision.
const setextPara = lines.find((l) => l.text.includes('Setext paragraph'));
check(
  'setext-looking paragraph stays a paragraph',
  setextPara?.cls.includes('ty-heading'),
  false
);
const hrWidgets = await page.evaluate(
  () => document.querySelectorAll('.ty-hr').length
);
check('a bare --- under text renders as a rule', hrWidgets, 1);

// Angle-bracket destinations may contain spaces; the widget must still build.
const angleImage = await page.evaluate(
  () => document.querySelectorAll('.ty-image img').length
);
check('angle-bracket image renders', angleImage >= 1, true);

// Typography is owned by src/styles/editor.css; a CM theme rule must not
// quietly override it. Body is serif, headings are sans.
const typography = await page.evaluate(() => {
  const body = getComputedStyle(document.querySelector('.cm-content')).fontFamily;
  const heading = document.querySelector('.ty-heading-1');
  return {
    body,
    heading: heading ? getComputedStyle(heading).fontFamily : null
  };
});
if (!/serif/i.test(typography.body) || /sans-serif/i.test(typography.body)) {
  failures.push(`body font should be serif, got ${typography.body}`);
} else {
  console.log('ok - body text uses the serif stack');
}
if (!typography.heading || !/sans-serif|-apple-system|system-ui/i.test(typography.heading)) {
  failures.push(`heading font should be sans, got ${typography.heading}`);
} else {
  console.log('ok - headings use the sans stack');
}

const quoteRows = lines.filter((l) => l.cls.includes('ty-quote'));
const plainQuote = quoteRows.find((l) => l.text.includes('quoted line'));
check('quote line is styled', !!plainQuote, true);
check('quote marker is hidden in preview', plainQuote?.text, 'quoted line');

// Nested markers all hide (one tinted row, no depth indent).
const nestedQuote = quoteRows.find((l) => l.text.includes('nested'));
check('nested quote markers all hide', nestedQuote?.text, 'nested quote');

// Documented limitation: a list marker after the quote stays raw; styling it
// would need gutters that don't fight the quote's left inset.
const quotedList = quoteRows.find((l) => l.text.includes('item'));
check(
  'list marker inside a quote stays raw (documented)',
  quotedList?.text,
  '- item'
);

const hasImageWidget = await page.evaluate(
  () => document.querySelectorAll('.ty-image').length >= 1
);
check('image renders as a widget, not raw markdown', hasImageWidget, true);
if (!hasImageWidget) {
  failures.push(
    `image line DOM: ${JSON.stringify(lines.map((l) => l.text))}`
  );
}

// The caret's own line must stay raw so the marker is editable. Click the
// quote row directly rather than counting ArrowUp presses.
const quoteRect = await page.evaluate(() => {
  const line = document.querySelector('.cm-line.ty-quote');
  if (!line) return null;
  const r = line.getBoundingClientRect();
  return { x: r.left + r.width - 60, y: r.top + r.height / 2 };
});
if (!quoteRect) {
  failures.push('no quote row found to click');
} else {
  await page.mouse.click(quoteRect.x, quoteRect.y);
  await page.waitForTimeout(250);
}
const active = await page.evaluate(() => {
  const line = document.querySelector('.cm-line.cm-activeLine');
  return line ? line.textContent : null;
});
check('quote marker returns on the caret line', active, '> quoted line');

// Tab must indent inside the editor instead of moving focus out of it.
await page.keyboard.press('Tab');
await page.waitForTimeout(200);
const afterTab = await page.evaluate(() => ({
  inEditor: !!document.activeElement?.closest?.('.cm-editor'),
  text: document.querySelector('.cm-line.cm-activeLine')?.textContent ?? null
}));
check('Tab keeps focus in the editor', afterTab.inEditor, true);
check('Tab indents the current line', afterTab.text, '  > quoted line');

await page.close();
await browser.close();

if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

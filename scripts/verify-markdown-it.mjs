// Headless check for the markdown-it demo fixture: base Markdown, GFM and the
// cheap inline plugins. Run after `npm run dev`:
//   node scripts/verify-markdown-it.mjs
//
// Image assertions never wait for network loads: the fixture points at
// octodex.github.com, so only the widget/broken-image handling is checked.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const APP_URL = process.env.APP_URL ?? 'http://localhost:1420';
const fixture = readFileSync(
  new URL('./fixtures/markdown-it.md', import.meta.url),
  'utf8'
);

const browser = await chromium.launch();
const errors = [];
const failures = [];
const todos = [];

// Tall enough to keep every fixture row in CodeMirror's viewport; otherwise
// virtualisation drops rows and assertions pass vacuously.
const page = await browser.newPage({ viewport: { width: 1200, height: 9000 } });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(APP_URL, { waitUntil: 'networkidle' });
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

function contains(name, haystack, needle) {
  if (typeof haystack === 'string' && haystack.includes(needle)) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: ${JSON.stringify(haystack)} does not contain ${JSON.stringify(needle)}`);
  }
}

async function loadDoc(name, text) {
  await page.evaluate(
    async ({ docName, docText }) => {
      if (!window.__whisperTabs) throw new Error('__whisperTabs test API missing');
      await window.__whisperTabs.openDoc(docName, docText);
    },
    { docName: name, docText: text }
  );
  await page.waitForTimeout(350);
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(350);
}

async function snapshot() {
  return page.evaluate(() =>
    [...document.querySelectorAll('.cm-line')].map((line, index) => ({
      index,
      cls: line.className.replace(/\bcm-line\b/, '').trim(),
      text: line.textContent ?? ''
    }))
  );
}

const byText = (lines, needle) => lines.find((line) => line.text.includes(needle));
const byExact = (lines, text) => lines.find((line) => line.text === text);

await loadDoc('markdown-it.md', fixture);
let lines = await snapshot();

if (lines.length < 200) {
  failures.push(`fixture rendered only ${lines.length} rows; viewport/queue problem`);
}

/* ---- Headings ---- */

const headings = [
  ['ty-heading-1', 'h1 Heading 😎'],
  ['ty-heading-2', 'h2 Heading'],
  ['ty-heading-3', 'h3 Heading'],
  ['ty-heading-4', 'h4 Heading'],
  ['ty-heading-5', 'h5 Heading'],
  ['ty-heading-6', 'h6 Heading']
];
for (const [cls, text] of headings) {
  const line = byExact(lines, text);
  check(`heading ${cls} renders its text`, line?.text, text);
  check(`heading ${cls} has its class`, line?.cls.includes(cls), true);
  if (line && line.text.includes('#')) {
    failures.push(`heading marker leaked: ${JSON.stringify(line.text)}`);
  }
}

/* ---- Horizontal rules ----
   3 in the "Horizontal Rules" section, plus the two `---` rules before the
   first heading (the demo starts with a rule too). */
const hrTotal = await page.evaluate(
  () => document.querySelectorAll('.ty-hr').length
);
check('thematic breaks render as widgets (total)', hrTotal, 5);
const hrInSection = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.cm-line')];
  const start = rows.findIndex((l) => l.textContent === 'Horizontal Rules');
  const end = rows.findIndex(
    (l, i) => i > start && l.textContent === 'Typographic replacements'
  );
  return rows
    .slice(start + 1, end)
    .filter((l) => l.querySelector('.ty-hr')).length;
});
check('___ / --- / *** in the HR section render 3 rules', hrInSection, 3);

/* ---- Typographer ---- */

check(
  '(c)(r)(tm) and +- are replaced',
  byExact(lines, '© © ® ® ™ ™ ±')?.text,
  '© © ® ® ™ ™ ±'
);
check(
  'ellipsis and punctuation runs collapse like markdown-it',
  byExact(lines, 'test… test… test… test?.. test!..')?.text,
  'test… test… test… test?.. test!..'
);
check(
  '!!!!!! / ???? / ,, / -- / --- follow typographer',
  byExact(lines, '!!! ??? ,  – —')?.text,
  '!!! ??? ,  – —'
);
check(
  'double and single quotes become curly',
  byExact(lines, '“Smartypants, double quotes” and ‘single quotes’')?.text,
  '“Smartypants, double quotes” and ‘single quotes’'
);

/* ---- Emphasis ---- */

const boldRows = lines.filter((line) => line.text === 'This is bold text');
check('both bold forms hide their markers', boldRows.length, 2);
const italicRows = lines.filter((line) => line.text === 'This is italic text');
check('both italic forms hide their markers', italicRows.length, 2);
const strikeRow = byExact(lines, 'Strikethrough');
check('strikethrough text is intact', strikeRow?.text, 'Strikethrough');
const strikeStyle = await page.evaluate(() => {
  const el = [...document.querySelectorAll('.ty-strike')].find(
    (node) => node.textContent === 'Strikethrough'
  );
  return el ? getComputedStyle(el).textDecorationLine : null;
});
check('strikethrough has line-through', strikeStyle, 'line-through');
for (const line of [...boldRows, ...italicRows, strikeRow].filter(Boolean)) {
  if (/[*_~]/.test(line.text)) failures.push(`emphasis marker leaked: ${line.text}`);
}

/* ---- Blockquotes ---- */

const quoteRows = lines.filter((line) => line.cls.includes('ty-quote'));
check('all blockquote rows are styled', quoteRows.length >= 6, true);
const blockquoteRow = quoteRows.find((line) =>
  line.text.includes('Blockquotes can also be nested')
);
const nestedQuoteRow = quoteRows.find((line) =>
  line.text.includes('additional greater-than signs')
);
const spacedQuoteRow = quoteRows.find((line) =>
  line.text.includes('with spaces between arrows')
);
contains('quote text renders', blockquoteRow?.text, 'Blockquotes can also be nested');
contains('nested quote text renders', nestedQuoteRow?.text, 'additional greater-than signs');
contains('space-separated nested quote renders', spacedQuoteRow?.text, 'with spaces between arrows');
for (const row of [blockquoteRow, nestedQuoteRow, spacedQuoteRow].filter(Boolean)) {
  if (row.text.includes('>')) failures.push(`quote marker leaked: ${JSON.stringify(row.text)}`);
}

/* ---- Lists ---- */

const bulletRows = lines.filter((line) => line.cls.includes('ty-list'));
check('bullet list rows are styled', bulletRows.length >= 8, true);
check('top-level bullet text is intact', byText(lines, 'Create a list by starting')?.text, 'Create a list by starting a line with +, -, or *');
for (const row of bulletRows) {
  if (/^[ \t]*[-*+][ \t]/.test(row.text)) {
    failures.push(`bullet marker leaked: ${JSON.stringify(row.text)}`);
  }
}
const orderedRows = lines.filter((line) => line.cls.includes('ty-ordered'));
check('ordered list rows are styled', orderedRows.length >= 7, true);
contains('ordered marker stays editable in preview', byText(lines, 'Lorem ipsum')?.text, '1. Lorem ipsum');
contains('ordered start offset is preserved', byText(lines, '57. foo')?.text, '57. foo');
if (!byText(lines, 'Ac tristique libero volutpat at')) {
  failures.push('nested plain-marker list row missing');
}

/* ---- Code ---- */

const indented = lines.filter((line) =>
  ['// Some comments', 'line 1 of code', 'line 2 of code', 'line 3 of code'].includes(
    line.text
  )
);
check('indented code rows are styled', indented.length, 4);
for (const row of indented) {
  if (!row.cls.includes('ty-codeblock')) {
    failures.push(`indented code missing ty-codeblock: ${JSON.stringify(row)}`);
  }
}
check(
  'indented code strips its four-space indent',
  indented.every((row) => !row.text.startsWith('    ')),
  true
);
const sampleFence = byExact(lines, 'Sample text here...');
check('fenced code content is styled', sampleFence?.cls.includes('ty-codeblock'), true);
const jsFence = byText(lines, 'const foo = function');
check('fenced code keeps its source text', jsFence?.text, 'const foo = function (bar) {');
const fenceRows = await page.evaluate(
  () => [...document.querySelectorAll('.ty-fence')].map((el) => el.textContent)
);
check('four fence delimiter rows are hidden', fenceRows.length, 4);
check('fence delimiter rows render empty', fenceRows.every((t) => t === ''), true);
if (lines.some((line) => line.text.includes('```'))) {
  failures.push('raw fence delimiter leaked into the preview');
}

/* ---- Tables ---- */

const tableHeaders = lines.filter((line) => line.cls.includes('ty-table-header'));
const tableRows = lines.filter((line) => line.cls.includes('ty-table-row'));
check('both table headers are styled', tableHeaders.length, 2);
check('both table bodies are styled', tableRows.length, 6);
for (const line of [...tableHeaders, ...tableRows]) {
  if (line.text.includes('|')) {
    failures.push(`raw pipe leaked from table: ${JSON.stringify(line.text)}`);
  }
}
contains('header cell text renders', tableHeaders[0]?.text, 'Option');
contains('body cell text renders', tableRows[0]?.text, 'path to data files');

/* ---- Links and images ---- */

const linkText = byExact(lines, 'link text');
check('inline link keeps only its label', linkText?.text, 'link text');
check('inline link label is marked clickable', await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent === 'link text');
  return line?.querySelector('.ty-link')?.textContent ?? null;
}), 'link text');
const titleLink = byExact(lines, 'link with title');
check('link title is not rendered as text', titleLink?.text, 'link with title');
if (lines.some((line) => line.text.includes('title text!'))) {
  failures.push('link title leaked into the preview');
}

const autolink = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find((l) =>
    l.textContent.includes('Autoconverted link')
  );
  return line?.querySelector('.ty-link')?.textContent ?? null;
});
check('bare URL becomes a linkify link', autolink, 'https://github.com/nodeca/pica');
const autolinkClass = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find((l) =>
    l.textContent.includes('Autoconverted link')
  );
  return line?.querySelector('.ty-link')?.className ?? null;
});
check('autolink uses the shared .ty-link mark', autolinkClass, 'ty-link');

const imageCount = await page.evaluate(
  () => document.querySelectorAll('.ty-image').length
);
check('three image widgets render (no network required)', imageCount >= 3, true);
if (lines.some((line) => line.text.includes('!['))) {
  failures.push('raw image markdown leaked into the preview');
}
if (lines.some((line) => line.text.includes('The Stormtroopocat'))) {
  failures.push('image title leaked into the preview');
}
if (lines.some((line) => line.text.includes('The Dojocat'))) {
  failures.push('reference image title leaked into the preview');
}
check(
  'reference image resolves and its definition row is hidden',
  await page.evaluate(() => {
    const def = document.querySelector('.cm-line.ty-link-def');
    return def ? def.textContent === '' : null;
  }),
  true
);
if (lines.some((line) => line.text.includes('[id]:'))) {
  failures.push('link definition row rendered as body text');
}

/* ---- Escaped inline HTML in the fixture headings ---- */

check('escaped <ins> heading shows the literal tag', byExact(lines, '<ins>')?.text, '<ins>');
check('escaped <mark> heading shows the literal tag', byExact(lines, '<mark>')?.text, '<mark>');
check(
  'escaped tags are not turned into HTML decorations',
  await page.evaluate(
    () => document.querySelectorAll('.ty-html-ins, .ty-html-mark').length
  ),
  0
);

/* ---- Inline plugin syntaxes ---- */

check(
  'emoji names render in the quote',
  byText(lines, 'Classic markup:')?.text,
  'Classic markup: 😉 😢 😆 😋'
);
check(
  'emoji emoticon shortcuts render',
  byText(lines, 'Shortcuts (emoticons):')?.text,
  'Shortcuts (emoticons): 🙂 🙁 😎 😉'
);
check('superscript plugin renders', byExact(lines, '19th')?.text, '19th');
check(
  'superscript content is marked',
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-line')].find(
      (l) => l.textContent === '19th'
    );
    return line?.querySelector('.ty-sup')?.textContent ?? null;
  }),
  'th'
);
check('subscript plugin renders', byExact(lines, 'H2O')?.text, 'H2O');
check(
  'subscript content is marked',
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-line')].find(
      (l) => l.textContent === 'H2O'
    );
    return line?.querySelector('.ty-sub')?.textContent ?? null;
  }),
  '2'
);
check('ins plugin renders', byExact(lines, 'Inserted text')?.text, 'Inserted text');
check(
  'ins content is marked',
  await page.evaluate(
    () => document.querySelector('.ty-ins')?.textContent ?? null
  ),
  'Inserted text'
);
check('mark plugin renders', byExact(lines, 'Marked text')?.text, 'Marked text');
check(
  'mark content is marked',
  await page.evaluate(
    () => document.querySelector('.ty-mark')?.textContent ?? null
  ),
  'Marked text'
);

/* ---- Unimplemented plugins: assert current raw behaviour, do not fail ---- */

const footnoteRef = byText(lines, 'Footnote 1 link[^first]');
check('TODO footnotes: reference stays raw', footnoteRef?.text, 'Footnote 1 link[^first].');
const footnoteDef = byText(lines, '[^first]: Footnote');
if (!footnoteDef || !footnoteDef.text.includes('[^first]:')) {
  failures.push('TODO footnotes: definition syntax changed unexpectedly');
}
todos.push('footnotes (references/definitions stay raw)');

const deflist = byExact(lines, ':   Definition 1');
check('TODO definition list: marker stays raw', deflist?.text, ':   Definition 1');
todos.push('definition lists (term/`:` marker stay raw)');

const abbrDef = byExact(lines, '*[HTML]: Hyper Text Markup Language');
check('TODO abbreviations: definition row stays raw', abbrDef?.text, '*[HTML]: Hyper Text Markup Language');
todos.push('abbreviations (`*[HTML]: …` stays raw, no `<abbr>`)');

const containerOpen = byExact(lines, '::: warning');
const containerClose = byExact(lines, ':::');
check('TODO containers: opening marker stays raw', containerOpen?.text, '::: warning');
check('TODO containers: closing marker stays raw', containerClose?.text, ':::');
todos.push('custom containers (`::: warning` stays raw)');

/* ---- Feature fixture for syntaxes absent from the demo source ---- */

const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const extra = [
  '# Extra syntax',
  '',
  'Bare https://example.com/a?b=1&c=2. and angle <https://example.com/b>.',
  '',
  '[ref link][r] and ![ref pic][r].',
  '',
  `[r]: ${PIXEL} "Ref title"`,
  '',
  `Inline ![title pic](${PIXEL} "Pic title") with title.`,
  '',
  'Inline <ins>inserted</ins> <mark>marked</mark> H<sub>2</sub>O 2<sup>3</sup> <code>x = 1</code> <br>after.',
  '',
  '<div>',
  '**block html**',
  '</div>',
  '',
  'Safe <script>alert(1)</script> and <span onclick="x()">click</span>.',
  '',
  'Entities &copy; &amp; &#35; &#x263A; &bogus;.',
  '',
  'Escapes \\*x\\* \\_y\\_ \\`z\\` \\<b> and \\\\ done.',
  '',
  'Hard break\\',
  'next line  ',
  'third line.',
  '',
  'Emoji :smile: :laughing: :blush: :heart: :+1: :wink:.',
  '',
  'Nested __bold *italic*__ text.',
  '',
  'Code `:smile: H~2~O ++x++ ==y== https://nope.test` stays.',
  '',
  'Link [label](https://example.test/:smile:) stays.',
  '',
  'tail'
].join('\n');

await loadDoc('markdown-it-extra.md', extra);
const extraLines = await snapshot();
const extraByText = (needle) => extraLines.find((line) => line.text.includes(needle));

check(
  'bare autolink excludes sentence punctuation',
  extraByText('Bare https://')?.text,
  'Bare https://example.com/a?b=1&c=2. and angle https://example.com/b.'
);
const extraLinks = await page.evaluate(() =>
  [...document.querySelectorAll('.ty-link')].map((el) => el.textContent)
);
check(
  'angle autolink becomes a link without brackets',
  extraLinks.includes('https://example.com/b'),
  true
);
check(
  'reference link label renders',
  extraByText('ref link and')?.text,
  'ref link and .'
);
check(
  'reference link is clickable',
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-line')].find((l) =>
      l.textContent.startsWith('ref link')
    );
    return line?.querySelector('.ty-link')?.textContent ?? null;
  }),
  'ref link'
);
check(
  'reference link definition row is hidden',
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.cm-line.ty-link-def')];
    return rows.length > 0 && rows.every((row) => row.textContent === '');
  }),
  true
);

const extraImages = await page.evaluate(() =>
  [...document.querySelectorAll('.ty-image img')].map((img) => ({
    src: img.getAttribute('src'),
    alt: img.getAttribute('alt'),
    title: img.getAttribute('title')
  }))
);
check('cached data-URI images render without network', extraImages.length, 2);
check(
  'reference image keeps its alt text',
  extraImages.some((img) => img.alt === 'ref pic'),
  true
);
check(
  'image title is an attribute, not body text',
  extraImages.some((img) => img.title === 'Pic title'),
  true
);
check(
  'image title text is not visible',
  extraLines.some((line) => line.text.includes('Pic title')),
  false
);

check(
  'inline HTML renders sanitized elements',
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-line')].find((l) =>
      l.textContent.includes('Inline inserted')
    );
    if (!line) return null;
    const classes = ['.ty-html-ins', '.ty-html-mark', '.ty-html-sub', '.ty-html-sup', '.ty-html-code'];
    return classes.map((sel) => line.querySelector(sel)?.textContent ?? null).join('|');
  }),
  'inserted|marked|2|3|x = 1'
);
check(
  'inline HTML no longer shows tags',
  extraByText('Inline inserted')?.text,
  'Inline inserted marked H2O 23 x = 1 after.'
);
check(
  'br tag becomes a real line break',
  await page.evaluate(
    () => document.querySelectorAll('.cm-line br').length > 0
  ),
  true
);
check(
  'block HTML tags are hidden and inner markdown renders',
  extraByText('block html')?.text,
  'block html'
);
check(
  'block HTML tag rows do not leak',
  extraLines.some((line) => line.text.includes('<div>') || line.text.includes('</div>')),
  false
);
check(
  'script tags are not injected as elements',
  await page.evaluate(
    () => document.querySelectorAll('.cm-content script, .cm-content [onclick]').length
  ),
  0
);
check(
  'unsafe tags stay visible as text',
  extraByText('Safe <script>')?.text,
  'Safe <script>alert(1)</script> and click.'
);

check(
  'entities decode to characters',
  extraByText('Entities')?.text,
  'Entities © & # ☺ &bogus;.'
);
check(
  'backslash escapes show literal characters',
  extraByText('Escapes')?.text,
  'Escapes *x* _y_ `z` <b> and \\ done.'
);

check('hard break marker is hidden', extraLines.some((line) => line.text === 'Hard break'), true);
check('hard break keeps a separate row', extraByText('next line')?.text, 'next line');
check('soft break keeps a separate row', extraByText('third line')?.text, 'third line.');

check(
  'required emoji names render',
  extraByText('Emoji')?.text,
  'Emoji 😄 😆 😊 ❤️ 👍 😉.'
);
check(
  'nested emphasis hides every marker',
  extraByText('Nested')?.text,
  'Nested bold italic text.'
);
check(
  'plugin syntaxes stay literal inside code spans',
  extraByText('Code ')?.text,
  'Code :smile: H~2~O ++x++ ==y== https://nope.test stays.'
);
check(
  'plugin syntaxes stay literal inside link URLs',
  extraByText('Link label')?.text,
  'Link label stays.'
);

await page.close();
await browser.close();

if (todos.length > 0) console.log(`TODO (not implemented): ${todos.join('; ')}`);
if (errors.length > 0) console.log('errors:', errors);
if (failures.length > 0) console.log('failures:', failures);
const pass = failures.length === 0 && errors.length === 0;
console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(pass ? 0 : 1);

// Headless check for the markdown-it demo fixture: base Markdown, GFM and the
// cheap inline plugins. Run after `npm run dev`:
//   node scripts/verify-markdown-it.mjs
//
// Image assertions never wait for network loads: the fixture points at
// octodex.github.com, so only the widget/broken-image handling is checked.
import { readFileSync } from 'node:fs';

import {
  finish,
  focusEnd,
  loadDoc as loadHarnessDoc,
  renderedDoc,
  scrollToLine,
  start
} from './lib/harness.mjs';

const fixture = readFileSync(
  new URL('./fixtures/markdown-it.md', import.meta.url),
  'utf8'
);

const todos = [];

const { browser, page, errors, failures, check } = await start();

function contains(name, haystack, needle) {
  if (typeof haystack === 'string' && haystack.includes(needle)) {
    console.log(`ok - ${name}`);
  } else {
    failures.push(`${name}: ${JSON.stringify(haystack)} does not contain ${JSON.stringify(needle)}`);
  }
}

async function loadDoc(name, text) {
  await loadHarnessDoc(page, name, text);
  // Park the caret at the end (waits for the active line) and remember how
  // many source lines the fixture has: the renderer must observe them all.
  await focusEnd(page);
  return text.split('\n').length;
}

/**
 * Rendered form of every fixture line. `renderedDoc` scrolls a window through
 * the document, so this works without a viewport tall enough to hold it.
 */
async function snapshot(sourceLineCount) {
  const doc = await renderedDoc(page);
  if (doc.length !== sourceLineCount) {
    failures.push(
      `fixture rendered ${doc.length}/${sourceLineCount} source lines; viewport/queue problem`
    );
  }
  if (doc.some((line) => line.text === null)) {
    failures.push('fixture left source lines unrendered after a scroll-through');
  }
  return doc.map((line) => ({
    index: line.line,
    cls: line.cls,
    text: line.text ?? '',
    marks: line.marks ?? []
  }));
}

const byText = (lines, needle) => lines.find((line) => line.text.includes(needle));
const byExact = (lines, text) => lines.find((line) => line.text === text);
/** Count a `ty-*` mark across every rendered line. */
const countMarks = (lines, needle) =>
  lines.reduce(
    (total, line) =>
      total +
      (line.marks ?? []).filter((mark) =>
        new RegExp(`(^|\\s)${needle}(\\s|$)`).test(mark.cls)
      ).length,
    0
  );

const markdownItLines = await loadDoc('markdown-it.md', fixture);
let lines = await snapshot(markdownItLines);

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
   first heading (the demo starts with a rule too). Counted from the rendered
   scroll-through: a `.ty-hr` widget belongs to one source line. */
const hrTotal = countMarks(lines, 'ty-hr');
check('thematic breaks render as widgets (total)', hrTotal, 5);
const hrStart = lines.findIndex((line) => line.text === 'Horizontal Rules');
const hrEnd = lines.findIndex(
  (line, i) => i > hrStart && line.text === 'Typographic replacements'
);
const hrInSection = lines
  .slice(hrStart + 1, hrEnd)
  .filter((line) =>
    line.marks.some((mark) => /(^|\s)ty-hr(\s|$)/.test(mark.cls))
  ).length;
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
await scrollToLine(page, '~~Strikethrough~~');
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
const fenceRows = lines
  .filter((line) => line.cls.split(/\s+/).includes('ty-fence'))
  .map((line) => line.text);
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
await scrollToLine(page, '[link text]');
check('inline link label is marked clickable', await page.evaluate(() => {
  const line = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent === 'link text');
  return line?.querySelector('.ty-link')?.textContent ?? null;
}), 'link text');
const titleLink = byExact(lines, 'link with title');
check('link title is not rendered as text', titleLink?.text, 'link with title');
if (lines.some((line) => line.text.includes('title text!'))) {
  failures.push('link title leaked into the preview');
}

await scrollToLine(page, 'Autoconverted link');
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

const imageCount = countMarks(lines, 'ty-image');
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
await scrollToLine(page, '[id]:');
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
  countMarks(lines, 'ty-html-ins') + countMarks(lines, 'ty-html-mark'),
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
await scrollToLine(page, '19^th^');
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
await scrollToLine(page, 'H~2~O');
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
await scrollToLine(page, '++Inserted text++');
check(
  'ins content is marked',
  await page.evaluate(
    () => document.querySelector('.ty-ins')?.textContent ?? null
  ),
  'Inserted text'
);
check('mark plugin renders', byExact(lines, 'Marked text')?.text, 'Marked text');
await scrollToLine(page, '==Marked text==');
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

const extraLineCount = await loadDoc('markdown-it-extra.md', extra);
const extraLines = await snapshot(extraLineCount);
const extraByText = (needle) => extraLines.find((line) => line.text.includes(needle));

check(
  'bare autolink excludes sentence punctuation',
  extraByText('Bare https://')?.text,
  'Bare https://example.com/a?b=1&c=2. and angle https://example.com/b.'
);
await scrollToLine(page, 'Bare https://');
const extraLinks = await page.evaluate(() =>
  [...document.querySelectorAll('.cm-line .ty-link')].map((el) => el.textContent)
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
await scrollToLine(page, '[ref link][r]');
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
  extraLines.filter((line) => line.cls.includes('ty-link-def')).length > 0 &&
    extraLines
      .filter((line) => line.cls.includes('ty-link-def'))
      .every((line) => line.text === ''),
  true
);

// Two data-URI images on different rows; collect each while it is rendered.
// The viewport may still show the previous image row, so dedupe by attributes.
const extraImages = [];
const seenImages = new Set();
for (const needle of ['![ref pic]', '![title pic]']) {
  await scrollToLine(page, needle);
  const found = await page.evaluate(() =>
    [...document.querySelectorAll('.cm-line .ty-image img')].map((img) => ({
      src: img.getAttribute('src'),
      alt: img.getAttribute('alt'),
      title: img.getAttribute('title')
    }))
  );
  for (const image of found) {
    const key = `${image.src}|${image.alt}|${image.title}`;
    if (seenImages.has(key)) continue;
    seenImages.add(key);
    extraImages.push(image);
  }
}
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

await scrollToLine(page, 'Inline <ins>inserted</ins>');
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
await scrollToLine(page, 'Safe <script>');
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
process.exit(finish({ errors, failures }));

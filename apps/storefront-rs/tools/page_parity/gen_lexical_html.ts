/**
 * Exact-output cases for the Lexical port (Rust `main_product/lexical.rs` and `richtext_html` in
 * `main_product/sanitize.rs`): each case is a stored body-copy value (a Lexical document saved as
 * an object, or a string), and the real TS answers:
 *
 * - `lexical`: `lexicalToHtml(asLexical(input))`, `null` when `asLexical` says no, `"<THROW>"`
 *   when it throws;
 * - `html`: `richtextHtml(input)` (what `richtextNode` draws), `"<THROW>"` when it throws;
 * - `stringHtml`: for an object input, `richtextHtml(JSON.stringify(input))` (the same document
 *   saved as a JSON string).
 *
 * The output is `apps/storefront-rs/src/pages/render/generated/lexical-html-cases.json`.
 *
 * Run a copy that sits in packages/blocks (imports pointed at `./src/`):
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-lexical-html.ts
 *   cd packages/blocks && bun --no-env-file gen-lexical-html.ts <out.json>
 */
import { writeFileSync } from 'node:fs'
import { asLexical, lexicalToHtml } from '../../../../packages/blocks/src/lexical-html'
import { richtextHtml } from '../../../../packages/blocks/src/richtext-html'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen-lexical-html.ts <out.json>')

type Json = Record<string, any>

// Lexical node helpers.
const t = (text: unknown, format: unknown = 0) => ({ type: 'text', text, format, detail: 0, mode: 'normal', style: '', version: 1 })
const p = (...children: unknown[]) => ({ type: 'paragraph', children, version: 1 })
const h = (tag: unknown, ...children: unknown[]) => ({ type: 'heading', tag, children, version: 1 })
const br = { type: 'linebreak', version: 1 }
const tab = { type: 'tab', version: 1 }
const doc = (...children: unknown[]) => ({ root: { type: 'root', children, direction: 'ltr', format: '', indent: 0, version: 1 } })
const li = (...children: unknown[]) => ({ type: 'listitem', children, value: 1, version: 1 })
const list = (listType: unknown, ...children: unknown[]) => ({ type: 'list', listType, children, start: 1, tag: 'ul', version: 1 })
const link = (url: unknown, ...children: unknown[]) => ({ type: 'link', url, children, version: 1 })
const img = (extra: Json) => ({ type: 'image', src: 'https://cdn.example.com/a.png', altText: 'A pad', ...extra })
const yt = (videoID: unknown) => ({ type: 'youtube', videoID, format: '' })
const cell = (...children: unknown[]) => ({ type: 'tablecell', headerState: 0, children })
const row = (...children: unknown[]) => ({ type: 'tablerow', children })

const CASES: [string, unknown][] = [
  // Documents and roots.
  ['empty-root', doc()],
  ['root-no-children', { root: { type: 'root' } }],
  ['root-null-children', { root: { type: 'root', children: null } }],
  ['root-string-children', { root: { type: 'root', children: 'x' } }],
  ['root-object-children', { root: { type: 'root', children: { a: 1 } } }],
  ['root-wrong-type', { root: { type: 'paragraph', children: [p(t('x'))] } }],
  ['root-array', { root: [] }],
  ['no-root', { children: [p(t('x'))] }],
  ['extra-keys', { ...doc(p(t('Hi'))), other: 1 }],
  // Paragraphs and text.
  ['one-paragraph', doc(p(t('Hello world')))],
  ['empty-paragraph', doc(p())],
  ['empty-text-paragraph', doc(p(t('')))],
  ['paragraph-no-children', doc({ type: 'paragraph' })],
  ['paragraphs', doc(p(t('One')), p(), p(t('Two')))],
  ['text-at-root', doc(t('bare'), t(' text', 1))],
  ['text-number', doc(p(t(42)))],
  ['text-null', doc(p(t(null)))],
  ['text-missing', doc(p({ type: 'text', format: 1 }))],
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 32, 64, 128, 129, 255, 1023].map(
    (f): [string, unknown] => [`format-${f}`, doc(p(t('x', f)))],
  ),
  ['format-negative', doc(p(t('x', -1)))],
  ['format-float', doc(p(t('x', 3.9)))],
  ['format-big', doc(p(t('x', 4294967297)))],
  ['format-2-31', doc(p(t('x', 2147483648 + 9)))],
  ['format-string', doc(p(t('x', '1')))],
  ['format-null', doc(p(t('x', null)))],
  ['format-bool', doc(p(t('x', true)))],
  // Escaping and unicode.
  ['escaping', doc(p(t('5 < 6 & "quotes" \'apos\' >')))],
  ['entities-in-text', doc(p(t('&amp; &lt;b&gt; &#39; &nbsp; &copy;')))],
  ['tags-in-text', doc(p(t('<script>alert(1)</script><b>x</b>')))],
  ['unicode', doc(p(t('नमस्ते 😀 café — “curly” ‘single’ … ₹1,999')))],
  ['rtl-and-zero-width', doc(p(t('مرحبا\u200b\u200d\u2060x')))],
  ['nbsp-and-odd-spaces', doc(p(t('a\u00a0b\u2003c\u3000d')))],
  ['line-separators', doc(p(t('a\u2028b\u2029c')))],
  ['newlines-in-text', doc(p(t('line one\nline two\r\nthree\ttab')))],
  ['bom-in-text', doc(p(t('\ufeffstart')))],
  ['astral', doc(p(t('𝒜𝓁𝓅𝒽𝒶 🏳️‍🌈 👩🏽‍💻')))],
  ['control-chars', doc(p(t('a\u0001b\u007fc')))],
  ['nul-char', doc(p(t('a\u0000b')))],
  // Line breaks and tabs.
  ['linebreaks', doc(p(t('a'), br, t('b'), br, br))],
  ['only-linebreak', doc(p(br))],
  ['tab', doc(p(t('a'), tab, t('b')))],
  ['only-tab', doc(p(tab))],
  // Headings.
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'H3', 'p', '', null, 3].map((tag): [string, unknown] => [`heading-${String(tag)}`, doc(h(tag, t('Title')))]),
  ['heading-missing-tag', doc({ type: 'heading', children: [t('T')] })],
  ['heading-empty', doc(h('h2'))],
  ['heading-formats', doc(h('h3', t('Big', 1), t(' and '), t('small', 2)))],
  // Quotes.
  ['quote', doc({ type: 'quote', children: [t('Said '), t('so', 1)] })],
  ['quote-empty', doc({ type: 'quote', children: [] })],
  ['quote-with-paragraph', doc({ type: 'quote', children: [p(t('inside'))] })],
  // Lists.
  ['list-bullet', doc(list('bullet', li(t('One')), li(t('Two'))))],
  ['list-number', doc(list('number', li(t('First')), li(t('Second'))))],
  ['list-check', doc(list('check', { ...li(t('Done')), checked: true }, { ...li(t('Open')), checked: false }))],
  ['list-missing-type', doc({ type: 'list', children: [li(t('x'))] })],
  ['list-Number-caps', doc(list('Number', li(t('x'))))],
  ['list-nested', doc(list('number', { type: 'listitem', children: [t('Outer'), list('bullet', li(t('Inner')))] }))],
  ['list-empty', doc(list('bullet'))],
  ['listitem-empty', doc(list('bullet', li()))],
  ['listitem-outside-list', doc(li(t('loose')))],
  ['list-with-links', doc(list('bullet', li(link('/a', t('A'))), li(t('B'))))],
  // Links.
  ['link-https', doc(p(t('See '), link('https://example.com/a?b=1&c=2', t('here')), t('.')))],
  ['link-http', doc(p(link('http://example.com', t('x'))))],
  ['link-mailto', doc(p(link('mailto:hi@example.com', t('mail'))))],
  ['link-tel', doc(p(link('tel:+919355074123', t('call'))))],
  ['link-root-relative', doc(p(link('/products/pad', t('pad'))))],
  ['link-relative', doc(p(link('products/pad', t('pad'))))],
  ['link-hash', doc(p(link('#specs', t('specs'))))],
  ['link-query', doc(p(link('?page=2', t('next'))))],
  ['link-protocol-relative', doc(p(link('//evil.example.com', t('x'))))],
  ['link-javascript', doc(p(link('javascript:alert(1)', t('x'))))],
  ['link-javascript-caps', doc(p(link('JavaScript:alert(1)', t('x'))))],
  ['link-javascript-space', doc(p(link(' javascript:alert(1)', t('x'))))],
  ['link-javascript-tab', doc(p(link('java\tscript:alert(1)', t('x'))))],
  ['link-data', doc(p(link('data:text/html,<b>x</b>', t('x'))))],
  ['link-ftp', doc(p(link('ftp://example.com/f', t('x'))))],
  ['link-other-scheme', doc(p(link('foo:bar', t('x'))))],
  ['link-https-caps', doc(p(link('HTTPS://EXAMPLE.COM/A', t('x'))))],
  ['link-quote-in-url', doc(p(link('https://example.com/?q="x"&y=<z>', t('x'))))],
  ['link-space-in-url', doc(p(link('https://example.com/a b', t('x'))))],
  ['link-unicode-url', doc(p(link('https://example.com/ü/नमस्ते', t('x'))))],
  ['link-colon-in-path', doc(p(link('a/b:c', t('x'))))],
  ['link-empty-url', doc(p(link('', t('plain'))))],
  ['link-missing-url', doc(p({ type: 'link', children: [t('plain')] }))],
  ['link-number-url', doc(p(link(5, t('plain'))))],
  ['link-blank-target', doc(p({ ...link('https://example.com', t('x')), target: '_blank' }))],
  ['link-self-target', doc(p({ ...link('https://example.com', t('x')), target: '_self' }))],
  ['link-rel-given', doc(p({ ...link('https://example.com', t('x')), rel: 'nofollow', target: null }))],
  ['link-no-children', doc(p(link('https://example.com')))],
  ['autolink', doc(p({ type: 'autolink', url: 'https://example.com', children: [t('example.com')] }))],
  ['link-formatted', doc(p(link('/a', t('bold', 1), t(' it', 2))))],
  ['link-nested-link', doc(p(link('/a', t('x'), link('/b', t('y')))))],
  ['link-unsafe-formatted', doc(p(link('javascript:x', t('kept', 1))))],
  ['link-mailto-odd', doc(p(link('mailto:', t('x'))))],
  ['link-trailing-space', doc(p(link('https://example.com/ ', t('x'))))],
  ['link-backslash', doc(p(link('/\\evil.com', t('x'))))],
  // Rules.
  ['horizontalrule', doc(p(t('a')), { type: 'horizontalrule' }, p(t('b')))],
  ['horizontalrule-in-paragraph', doc(p(t('a'), { type: 'horizontalrule' }))],
  // Code.
  ['code-block', doc({ type: 'code', language: 'js', children: [{ type: 'code-highlight', text: 'let x = 1 < 2', highlightType: 'keyword' }, br, { type: 'code-highlight', text: '&& "y"' }] })],
  ['code-empty', doc({ type: 'code', children: [] })],
  ['code-text-itself', doc({ type: 'code', text: 'own text', children: [t('ignored')] })],
  ['code-nested', doc({ type: 'code', children: [{ type: 'x', children: [t('deep'), br] }, tab] })],
  ['code-primitive-kids', doc({ type: 'code', children: [5, 'str', true, [], t('ok')] })],
  ['code-null-kid', doc({ type: 'code', children: [t('a'), null] })],
  ['code-bad-kids', doc({ type: 'code', children: [{ type: 'x', children: 'nope' }] })],
  // Tables.
  ['table', doc({ type: 'table', children: [row(cell(p(t('Head'))), cell(p(t('Er')))), row(cell(p(t('a & b'))), cell(p(t('c'), br, t('d'))))] })],
  ['table-empty-row', doc({ type: 'table', children: [row()] })],
  ['table-one-cell', doc({ type: 'table', children: [row(cell(p(t('only'))))] })],
  ['table-row-text-kids', doc({ type: 'table', children: [{ type: 'tablerow', children: [t('x'), br, t('y', 1)] }] })],
  ['table-empty-cells', doc({ type: 'table', children: [row(cell(), cell(), cell(p(t('z'))))] })],
  ['table-odd-children', doc({ type: 'table', children: [p(t('not a row')), row(cell(p(t('r'))))] })],
  ['tablerow-at-root', doc(row(cell(p(t('loose'))), cell(p(t('row')))))],
  ['table-null-cell', doc({ type: 'table', children: [row(cell(p(t('a'))), null)] })],
  // Collapsibles.
  ['collapsible', doc({ type: 'collapsible-container', open: true, children: [{ type: 'collapsible-title', children: [t('Title & <more>')] }, { type: 'collapsible-content', children: [p(t('Body'))] }] })],
  ['collapsible-empty-title', doc({ type: 'collapsible-container', children: [{ type: 'collapsible-title', children: [] }] })],
  ['collapsible-title-formats', doc({ type: 'collapsible-title', children: [t('B', 1), br, t('c')] })],
  // Images.
  ['image', doc(img({}))],
  ['image-in-paragraph', doc(p(t('Look: '), img({ width: 300, height: 200 })))],
  ['image-http', doc(img({ src: 'http://cdn.example.com/a.png' }))],
  ['image-root-relative', doc(img({ src: '/media/a.png' }))],
  ['image-protocol-relative', doc(img({ src: '//cdn.example.com/a.png' }))],
  ['image-relative', doc(img({ src: 'media/a.png' }))],
  ['image-data', doc(img({ src: 'data:image/png;base64,AAAA' }))],
  ['image-javascript', doc(img({ src: 'javascript:alert(1)' }))],
  ['image-caps-scheme', doc(img({ src: 'HTTPS://cdn.example.com/a.png' }))],
  ['image-missing-src', doc({ type: 'image', altText: 'x' })],
  ['image-number-src', doc(img({ src: 5 }))],
  ['image-alt-escaping', doc(img({ altText: 'A "quoted" <alt> & \'more\'' }))],
  ['image-alt-missing', doc({ type: 'image', src: '/a.png' })],
  ['image-alt-number', doc(img({ altText: 7 }))],
  ['image-src-escaping', doc(img({ src: 'https://cdn.example.com/a.png?x=1&y="2"' }))],
  ['image-width-round-up', doc(img({ width: 100.5, height: 50.4 }))],
  ['image-width-small', doc(img({ width: 0.4, height: 0.5 }))],
  ['image-width-zero', doc(img({ width: 0, height: -5 }))],
  ['image-width-string', doc(img({ width: '100', height: 'inherit' }))],
  ['image-width-huge', doc(img({ width: 1e21, height: 123456789012 }))],
  ['image-width-tiny-fraction', doc(img({ width: 0.49999999999999994, height: 2.5 }))],
  ['image-unicode-src', doc(img({ src: 'https://cdn.example.com/ü a.png' }))],
  // YouTube.
  ['youtube', doc(yt('dQw4w9WgXcQ'))],
  ['youtube-short-id', doc(yt('abc'))],
  ['youtube-6', doc(yt('abc_-1'))],
  ['youtube-20', doc(yt('a'.repeat(20)))],
  ['youtube-21', doc(yt('a'.repeat(21)))],
  ['youtube-bad-chars', doc(yt('dQw4w9W<gXcQ'))],
  ['youtube-number', doc(yt(12345678))],
  ['youtube-missing', doc({ type: 'youtube' })],
  ['youtube-newline', doc(yt('dQw4w9WgXcQ\n'))],
  ['youtube-in-paragraph', doc(p(t('Watch'), yt('dQw4w9WgXcQ')))],
  // Unknown and odd nodes.
  ['unknown-with-children', doc({ type: 'mystery', children: [p(t('kept'))] })],
  ['unknown-with-text', doc(p({ type: 'mystery', text: 'dropped' }))],
  ['untyped-node', doc({ children: [t('x')] })],
  ['type-number', doc({ type: 5, children: [t('x')] })],
  ['hashtag-and-mention', doc(p({ type: 'hashtag', text: '#tag' }, { type: 'mention', text: '@me', children: [] }))],
  ['overflow-node', doc(p({ type: 'overflow', children: [t('over')] }))],
  ['mark-node', doc(p({ type: 'mark', ids: ['a'], children: [t('marked')] }))],
  ['layout-container', doc({ type: 'layout-container', children: [{ type: 'layout-item', children: [p(t('col 1'))] }, { type: 'layout-item', children: [p(t('col 2'))] }] })],
  ['primitive-kids', doc(5, 'str', true, false, [], [p(t('in array'))], p(t('real')))],
  ['null-kid', doc(p(t('a')), null)],
  ['null-kid-deep', doc(p(t('a'), null))],
  ['children-string', doc({ type: 'paragraph', children: 'abc' })],
  ['children-number', doc({ type: 'heading', tag: 'h2', children: 1 })],
  ['children-false', doc({ type: 'list', children: false })],
  ['children-object', doc({ type: 'quote', children: { 0: t('x') } })],
  ['aligned-and-indented', doc({ ...p(t('Centre')), format: 'center', indent: 2 })],
  ['direction-rtl', doc({ ...p(t('مرحبا')), direction: 'rtl' })],
  ['deep-nesting', doc(p(link('/a', { type: 'mystery', children: [{ type: 'mystery', children: [t('deep', 3)] }] })))],
  // A whole description.
  ['full-description', doc(
    h('h2', t('Shape & feel')),
    p(t('Small, '), t('flat', 1), t(' and '), t('fast', 2), t('.')),
    list('bullet', li(t('Weight: 60 g')), li(t('Cable: '), link('/cables', t('1.8 m paracord')))),
    { type: 'quote', children: [t('The best pad I have used.')] },
    { type: 'horizontalrule' },
    h('h3', t('In the box')),
    list('number', li(t('Pad')), li(t('Sleeve'))),
    p(img({ src: '/media/box.jpg', altText: 'Box', width: 800, height: 600 })),
    p(t('Questions? '), link('mailto:help@example.com', t('Write to us')), t(' or '), { ...link('https://wa.me/919355074123', t('WhatsApp')), target: '_blank' }),
  )],
  // Strings (the same documents saved as JSON text, and strings that are not Lexical).
  ['string-doc', JSON.stringify(doc(p(t('Saved as text'), t(' & bold', 1))))],
  ['string-doc-leading-space', `  \n\t${JSON.stringify(doc(p(t('x'))))}`],
  ['string-doc-trailing-space', `${JSON.stringify(doc(p(t('x'))))}\n  `],
  ['string-doc-nbsp-lead', `\u00a0${JSON.stringify(doc(p(t('x'))))}`],
  ['string-doc-bom-lead', `\ufeff${JSON.stringify(doc(p(t('x'))))}`],
  ['string-doc-pretty', JSON.stringify(doc(p(t('pretty'))), null, 2)],
  ['string-doc-escapes', '{"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"\\u00e9\\u0026\\n\\"q\\" \\ud83d\\ude00 \\/","format":1}]}]}}'],
  ['string-doc-empty', '{"root":{"type":"root","children":[]}}'],
  ['string-doc-no-children', '{"root":{"type":"root"}}'],
  ['string-doc-throws', '{"root":{"type":"root","children":[null]}}'],
  ['string-doc-dup-keys', '{"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"first"}]}]},"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"second"}]}]}}'],
  ['string-doc-big-number', '{"root":{"type":"root","children":[{"type":"image","src":"/a.png","altText":"","width":12345678901234567890}]}}'],
  ['string-doc-exp-number', '{"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"x","format":1e0}]}]}}'],
  ['string-doc-neg-zero', '{"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"x","format":-0}]}]}}'],
  ['string-invalid-json', '{"root":{"type":"root","children":['],
  ['string-invalid-json-html', '{"root": <b>x</b>'],
  ['string-trailing-comma', '{"root":{"type":"root","children":[],}}'],
  ['string-single-quotes', "{'root':{'type':'root'}}"],
  ['string-other-json', '{"title":"Not lexical","body":"<p>x</p>"}'],
  ['string-root-string', '{"root":"root"}'],
  ['string-root-no-type', '{"root":{}}'],
  ['string-array-json', '[{"root":{"type":"root"}}]'],
  ['string-brace-text', '{curly} text & more'],
  ['string-html', '<p>Plain <strong>HTML</strong> copy</p>'],
  ['string-plain', 'Plain copy\nwith a line\n\nand a paragraph'],
  ['string-blank', '   '],
  ['string-empty', ''],
  ['string-doc-html-inside', JSON.stringify(doc(p(t('<p>not html</p>'))))],
  // Objects that are not Lexical documents.
  ['object-other', { title: 'x' }],
  ['object-root-null', { root: null }],
]

const THROW = '<THROW>'
const attempt = (f: () => string | null): string | null => {
  try {
    return f()
  } catch {
    return THROW
  }
}

const results = CASES.map(([name, input]) => {
  const lexical = attempt(() => {
    const l = asLexical(input)
    return l ? lexicalToHtml(l) : null
  })
  const html = attempt(() => richtextHtml(input))
  const stringHtml = typeof input === 'string' ? null : attempt(() => richtextHtml(JSON.stringify(input)))
  return { name, input, lexical, html, stringHtml }
})
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)

/**
 * Inputs of the shared parser fixtures. `generate.ts` runs them through this package and writes
 * `cases.json` (input + expected output); `fixtures.test.ts` checks the TS parser still gives it,
 * and the Rust port (`apps/storefront-rs/src/jinja`) reads the same file and must give the same.
 * Add a case here, then run `bun test/fixtures/generate.ts`.
 */
import { readFileSync } from 'node:fs'

const lines = (l: string[]) => l.join('\n')

/** Front matter text (parsed with firstLine 2). */
export const frontMatter: Record<string, string> = {
  every_type: lines([
    'name: Hero',
    'description: "Big picture: heading and button"',
    'limit: 3',
    'settings:',
    '  heading: text = "New arrivals", placeholder "Type a heading"',
    '  note: textarea',
    '  body: richtext = "<p>Hi \\"you\\"</p>"',
    '  columns: number(1..6) = 4',
    '  height: range(300..900, step 50, unit "px") = 600',
    '  show_badge: checkbox = true, label "Show the badge", info "Small round label"',
    '  align: select(left, center "Middle", right) = center',
    '  cols: select(2, 3, 4) = 4',
    '  background: color = "#ffffff"',
    '  image: image',
    '  button: link',
    '  product: product',
    '  collection: collection = "all"',
    '  menu: menu = "main-menu"',
    '  video: video, when image not set_x',
    '  textPosition: select(left, right) = left, when show_badge is true',
  ]),
  shopify_types: lines([
    'name: Converted',
    'settings:',
    '  scheme: color_scheme = "scheme-1"',
    '  button_link: url = "/collections/all"',
    '  heading: inline_richtext = "<em>Hi</em>"',
    '  code: html',
    '  font: font_picker = "assistant_n4"',
    '  picks: product_list',
    '  lists: collection_list',
    '  news: blog',
    '  story: article',
    '  about: page',
    '  clip: video_url',
    '  bad: product_list = "x"',
  ]),
  blocks_presets: lines([
    'name: FAQ',
    'settings:',
    '  heading: text = "Questions"',
    'blocks: max 30',
    '  question: max 20, label "Question"',
    '    title: text = "Delivery?"',
    '    answer: richtext',
    '  contact:',
    '    button: link',
    'presets:',
    '  - FAQ: question, question, contact',
    '    heading = "Ask us"',
    '  - "Odd: name"',
  ]),
  errors_per_line: lines([
    'name: Hero',
    'settings:',
    '  heading: picture',
    '  title: text = Hello',
    '  title: text',
    '  on: checkbox = "yes"',
    '  size: range(10..5)',
    '\tbad: text',
    '   odd: text',
    '  layout: select() = x',
    '  height: range(0..10) = 20',
    '  image: image = "x.jpg"',
    '  c: color = "red"',
    '  t: text = "open',
    'colour: red',
    '  late: text',
  ]),
  schema_checks: lines([
    'settings:',
    '  a: text, when ghost is 1',
    '  a: textarea',
    'blocks:',
    '  slide: min 3, max 2',
    '  slide:',
    'presets:',
    '  - P: slide, nope',
    '    missing = 1',
  ]),
  comments: lines(['# a section', 'name: Hero # the name', 'settings:', '  c: color = "#112233" # white']),
  odd_numbers_and_words: lines([
    'name: N',
    'settings:',
    '  a: select(12a, 1.5x, -3, 2.50) = 12a',
    '  b: number(-5..5.5, step 0.5) = -1',
    '  c: range(1..10, step 0) = 2',
    '  d: range(1..10, size 2)',
    '  e: number(1..x)',
    '  f: select(a, a)',
    '  g: select(a b)',
    '  h: text = "x" label "y"',
    '  i: text, colour "x"',
    '  j: text = "bad \\q escape"',
    '  k: text, when j maybe 2',
    '  l: text, when j set',
    '  9m: text',
    '  n: checkbox(1)',
    '  o: select = a',
    '  p: range = 4',
    '  q: color = ""',
    '  r: color = "#ABCD"',
    '  s: text = "é 七殺 ok" , label "Ünïcode ✓"',
    '  t: text = "七殺", info @',
    '  u: select(x "X" , y) = y',
    '  v: number = "4"',
    '  w:',
    '  x text',
  ]),
  top_level_problems: lines([
    'name:',
    'name: Again',
    'description: "quoted" trailing',
    'limit: 0',
    'limit: 2',
    'settings: extra',
    'blocks: max 2, min 1',
    '  b1: max -1',
    '  b2: label x',
    '  b3: max 1 min 2',
    '  b-4:',
    '    t: text',
    'presets:',
    '  FAQ',
    '  - ',
    '  - "Quoted" junk',
    '  - P: b1 b2',
    '  - P2: b1, 3x',
    '    x 1',
    '    heading = 1 2',
    '      deep: text',
    'what is this',
    '"quoted": key',
  ]),
  preset_rules: lines([
    'name: P',
    'settings:',
    '  heading: text',
    '  n: number(1..3)',
    '  ok: checkbox',
    'blocks: max 1',
    '  b:',
    'presets:',
    '  - Many: b, b',
    '    heading = 4',
    '    n = 9',
    '    ok = "yes"',
    '    heading = "two"',
    '  - "Unclosed',
  ]),
  camel_labels: lines([
    'name: L',
    'settings:',
    '  textPosition: text',
    '  button_2: text',
    '  aBCd: text',
    '  _lead: text',
    '  x__y: text',
    '  HTMLThing: text',
  ]),
}

/** Whole section files. */
export const sectionFiles: Record<string, string> = {
  crlf_bom:
    '\uFEFF---\r\nname: Hero\r\nsettings:\r\n  heading: text\r\n---\r\n<h1>{{ heading }}</h1>\r\n\r\n<style>\r\n.h { color: red; }\r\n</style>\r\n',
  style_in_middle: '---\nname: A\n---\n<style>.a{}</style>\n<p>x</p>\n',
  no_opening: '<p>x</p>',
  never_closed: '---\nname: A\n',
  two_styles: '---\nname: A\n---\n<p>x</p>\n<style>.a{}</style>\n<style>.b{}</style>\n  \n',
  empty_body: '---\nname: A\n---\n',
  dashes_with_spaces: '  ---  \nname: A\n ---\n<p>{{ a }}</p>',
}

/** The section files in docs/theme-format.md (first look + three examples). */
export function docExamples(): Record<string, string> {
  const doc = readFileSync(new URL('../../../../docs/theme-format.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n') // a Windows checkout has CRLF
  const files = [...doc.matchAll(/```html\n(---\n[\s\S]*?)```/g)].map((m) => m[1] as string)
  return Object.fromEntries(files.map((f, i) => [`doc_example_${i}`, f]))
}

/** CSS scoping: [css, scope class]. */
export const css: Record<string, [string, string]> = {
  list: ['.a, h2 > b:not(.x, .y) { color: red }', 's-hero'],
  at_rules: [
    '/* c */ @media (max-width: 48rem) { .a { x: 1 } } @keyframes spin { from { a: 1 } to { a: 2 } } @supports (display: grid) { .b { y: 2 } } @font-face { font-family: X }',
    's-x',
  ],
  own: [':scope { a: 1 } :root { --b: 2 } body.dark .c { d: 3 }', 's-h'],
  braces_in_strings: ['.q::before { content: "}" }', 's-h'],
  imports_and_layers: [
    '@import url("x.css"); @layer base { html { a: 1 } .p, .q { b: 2 } } @container card (min-width: 20rem) { .t { c: 3 } } bodyx { d: 4 } .z{}',
    's-p',
  ],
  nested_media: ['@media screen { @supports (x: y) { a:hover, [data-a="1,2"] { e: 5 } } }', 's-n'],
  unclosed: ['.a { b: 1 ', 's-u'],
}

/** scopeClass inputs. */
export const scopeClasses = ['sections/product-grid.section', 'hero.section', 'a\\b c.d.section', 'plain']

/**
 * Exact cases for an imported (Liquid) theme's links in a subfolder market (Rust
 * `render/market_links.rs`, `with_market_prefix`): Next's `withMarketPrefix`
 * (apps/storefront/src/lib/liquid-market-links.ts) over a corpus of real page HTML (every
 * case's `html` in the React parity files, the Blocks fixtures, the editor bench's Liquid
 * sources) and crafted edge cases, for several prefixes.
 *
 * The corpus is several megabytes, so each corpus output is kept as its length and the first 16
 * hex digits of its SHA-256; the crafted cases keep their whole output. No React, no network:
 *
 *   bun --no-env-file apps/storefront-rs/tools/page_parity/gen_market_links.ts \
 *     apps/storefront-rs/src/pages/render/testdata/market_links_cases.json
 *
 * Run from the repository root (the corpus paths are relative to it). Run it again whenever one
 * of the corpus files is regenerated: the digests are of today's files.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { marketHref, withMarketPrefix } from '../../../storefront/src/lib/liquid-market-links'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_market_links.ts <cases.json>')

const PREFIXES = ['/ae', '/en-us', '/np', '/', '']

const BLOCKS = 'apps/storefront-rs/src/pages/render/blocks/testdata'
/** Case files: each a list of cases with an `html` string. */
const CASE_FILES = [
  `${BLOCKS}/sections_cases.json`,
  `${BLOCKS}/home_cases.json`,
  `${BLOCKS}/content_cases.json`,
  `${BLOCKS}/content_kit_cases.json`,
  `${BLOCKS}/blocks_cart_cases.json`,
  'apps/storefront-rs/src/pages/render/own/testdata/cart_cases.json',
]
/** Whole files, read as text. */
const TEXT_DIRS: [string, string][] = [
  [BLOCKS, '.html'],
  ['apps/editor-bench/themes/liquid/sections', '.liquid'],
  ['apps/editor-bench/themes/liquid/snippets', '.liquid'],
]

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16)

type Source = { path: string; index: number | null; html: string }
const sources: Source[] = []
for (const path of CASE_FILES) {
  const cases = JSON.parse(readFileSync(path, 'utf8')) as { html?: unknown }[]
  cases.forEach((c, index) => {
    if (typeof c.html === 'string') sources.push({ path, index, html: c.html })
  })
}
for (const [dir, ext] of TEXT_DIRS) {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    continue
  }
  for (const name of names.filter((n) => n.endsWith(ext)).sort()) {
    const path = `${dir}/${name}`
    sources.push({ path, index: null, html: readFileSync(path, 'utf8') })
  }
}

const corpus = sources.map((s) => ({
  path: s.path,
  index: s.index,
  out: PREFIXES.map((p) => {
    const html = withMarketPrefix(s.html, p)
    return [Buffer.byteLength(html, 'utf8'), digest(html)]
  }),
}))

/** Edges of the regex and of `marketHref`. */
const CRAFTED = [
  '<a href="/">home</a><a href="/collections/all">all</a><form action="/cart/add" method="post"></form>',
  "<a href='/products/x?variant=1#top'>x</a><form action='/search'><input name=q></form>",
  '<a href="/ae">in</a><a href="/ae/products/x">in</a><a href="/ae?x=1">in</a><a href="/aeroplane">out</a>',
  '<a href="/en-us">in</a><a href="/en-usa">out</a><a href="/en-us/">in</a>',
  '<link href="/cdn/shop/t/1/assets/base.css"><script src="/cdn/x.js"></script><a href="/cdnx">x</a>',
  '<a href="/theme-actions/cart">a</a><a href="/_next/x">b</a><a href="/api/x">c</a><a href="/assets/x">d</a><a href="/files/x">e</a><a href="/favicon.ico">f</a><a href="/favicon">g</a><a href="/files">h</a>',
  '<a href="//cdn.example.com/x">a</a><a href="https://example.com/x">b</a><a href="#top">c</a><a href="mailto:x@y.z">d</a><a href="">e</a>',
  '<a data-href="/x">a</a><a xhref="/y">b</a><a HREF="/z">c</a><a href = "/w">d</a><a href=/bare>e</a>',
  '<a href="/q\'x">a</a><a href=\'/q"x\'>b</a><a href="/ok">c</a>',
  'href="/start" and action="/end"',
  '<a\nhref="/nl">a</a><a\thref="/tab">b</a><a _href="/u">c</a><a -href="/d">d</a>',
  '<a href="/products/café-ünïcode">₹</a><a href="/pages/नमस्ते">hi</a>',
  '<a href="/collections/{{ collection.handle }}">liquid</a><a href="{{ routes.cart_url }}">r</a>',
  '<a href="/"></a><a href="/?q=1">q</a><a href="/#x">h</a>',
  '<form action="/contact#contact_form" method="post" accept-charset="UTF-8"><input type="hidden" name="form_type" value="contact"></form>',
  '<a href="/products/x"',
  'href="/a"href="/b"action=\'/c\'',
]
const crafted = CRAFTED.flatMap((html) => PREFIXES.map((prefix) => ({ html, prefix, out: withMarketPrefix(html, prefix) })))

const HREFS = ['/', '/x', '/ae', '/ae/', '/ae?x', '/aex', '//x', 'x', '', '/cdn', '/cdn/', '/cdnx', '/favicon.ico', '/theme-actions']
const hrefs = HREFS.flatMap((path) => PREFIXES.map((prefix) => ({ path, prefix, out: marketHref(path, prefix) })))

writeFileSync(out, `${JSON.stringify({ prefixes: PREFIXES, corpus, crafted, hrefs }, null, 1)}\n`)
console.log(`${corpus.length} corpus files/cases × ${PREFIXES.length} prefixes, ${crafted.length} crafted, ${hrefs.length} hrefs`)

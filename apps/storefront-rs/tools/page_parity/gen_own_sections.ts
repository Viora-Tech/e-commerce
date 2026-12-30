/**
 * The stylesheets of our own sections drawn on plain pages (`apps/storefront/src/lib/plain-html/
 * own/`, Rust `src/pages/render/own/`): for each piece, the blocks rules (packages/blocks/src/
 * styles, in the order the React page loads them) whose selectors name only that piece's classes,
 * comments and spaces taken out. The React page has the whole blocks stylesheet before the
 * theme's; the plain page puts these rules at the same spot (`own/css.ts`).
 *
 *   cd apps/storefront && bun --no-env-file ../storefront-rs/tools/page_parity/gen_own_sections.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { COLLECTION_ISLAND } from '../../../storefront/src/lib/plain-html/own/collection'
import { richTextBlockHtml } from '../../../storefront/src/lib/plain-html/own/richtext'
import { RICHTEXT_CASES } from '../../../storefront/src/lib/plain-html/own/richtext-cases'

const stylesDir = join(import.meta.dir, '../../../../packages/blocks/src/styles')

/** Every file `index.css` pulls in, depth first, in load order. */
function files(name: string, seen = new Set<string>()): string[] {
  if (seen.has(name)) return []
  seen.add(name)
  const src = readFileSync(join(stylesDir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  const own: string[] = []
  for (const line of src.split('\n')) {
    const m = /^@import\s+"\.\/([^"]+)";/.exec(line.trim())
    if (m?.[1]) out.push(...files(m[1], seen))
  }
  own.push(name)
  return [...out, ...own]
}

const strip = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]+;/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .trim()

type Block = { head: string; body: string }

/** Top-level `head{body}` blocks of minified CSS. */
function blocks(css: string): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) break
    let depth = 1
    let j = open + 1
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    out.push({ head: css.slice(i, open).trim(), body: css.slice(open + 1, j - 1) })
    i = j
  }
  return out
}

/** Split a selector list on top-level commas. */
function selectors(head: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of head) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

const CONTEXT = (c: string) => c === 'shopify-section' || c.startsWith('color-')

function keepSelector(sel: string, wanted: (c: string) => boolean): boolean {
  const classes = [...sel.matchAll(/\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g)].map((m) => m[1] ?? '')
  const own = classes.filter((c) => !CONTEXT(c))
  return own.length > 0 && own.every(wanted)
}

function extract(css: string, wanted: (c: string) => boolean): string {
  let out = ''
  for (const b of blocks(css)) {
    if (b.head.startsWith('@media') || b.head.startsWith('@supports') || b.head.startsWith('@container')) {
      const inner = extract(b.body, wanted)
      if (inner) out += `${b.head}{${inner}}`
    } else if (b.head.startsWith('@')) {
      // keyframes, font faces, layers: none of ours need them here
    } else {
      const kept = selectors(b.head).filter((s) => keepSelector(s, wanted))
      if (kept.length) out += `${kept.join(',')}{${b.body}}`
    }
  }
  return out
}

const prefixes =
  (...list: string[]) =>
  (c: string) =>
    list.some((p) => c === p || c.startsWith(`${p}__`) || c.startsWith(`${p}--`))

const all = strip(files('index.css').map((f) => readFileSync(join(stylesDir, f), 'utf8')).join('\n'))

/** Tailwind utilities the pieces use (the React page's `@layer utilities`), written out. */
const UTIL = {
  frame:
    '@layer utilities{.relative{position:relative}.flex{display:flex}.flex-col{flex-direction:column}.items-start{align-items:flex-start}.items-center{align-items:center}.items-end{align-items:flex-end}.text-left{text-align:left}.text-center{text-align:center}.text-right{text-align:right}.max-w-\\[48rem\\]{max-width:48rem}.max-w-\\[90rem\\]{max-width:90rem}.max-w-none{max-width:none}}',
  // The tag pills' utilities as Tailwind writes them, with its theme values filled in (the plain
  // page has no Tailwind theme variables). `border-ink!`, `bg-ink!`, `text-surface!` and
  // `hover:text-ink!` are not in the storefront build (no such colours), so React has none either.
  blog:
    '@layer utilities{.text-muted{color:var(--muted)}.text-muted\\!{color:var(--muted)!important}.flex{display:flex}.flex-wrap{flex-wrap:wrap}.gap-2{gap:.5rem}.rounded-\\[var\\(--radius-button\\)\\]{border-radius:var(--radius-button)}.border{border-style:solid;border-width:1px}.border-line{border-color:var(--line)}.px-3{padding-inline:.75rem}.py-1\\.5{padding-block:.375rem}.text-sm{font-size:.875rem;line-height:calc(1.25/.875)}.transition-colors{transition-property:color,background-color,border-color,outline-color,text-decoration-color,fill,stroke;transition-timing-function:cubic-bezier(.4,0,.2,1);transition-duration:.15s}}',
}

/**
 * The Tailwind utilities a writer's classes name, compiled with the storefront's Tailwind and its
 * colour tokens (globals.css `@theme inline`), theme values written in (the plain page has no
 * Tailwind theme variables). The classes are read from the writer's source: every `class="..."`
 * string and the constants above it, plus a `// tw:` line for classes only the script adds.
 */
async function utilities(writer: string): Promise<string> {
  const src = readFileSync(writer, 'utf8')
  const names = new Set<string>()
  const add = (text: string) => {
    for (const c of text.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (c) names.add(c.replace(/&amp;/g, '&'))
  }
  for (const m of src.matchAll(/class="([^"]*)"/g)) add(m[1] ?? '')
  // A Rust writer (`src/pages/render/own/*.rs`): its escaped `class=\"...\"` strings.
  for (const m of src.matchAll(/class=\\"([^"\\]*)\\"/g)) add(m[1] ?? '')
  for (const m of src.matchAll(/^const [A-Z_]+ =\s*'([^']*)'/gm)) add(m[1] ?? '')
  for (const m of src.matchAll(/^\/\/ tw: (.*)$/gm)) add(m[1] ?? '')
  const req = createRequire(join(process.cwd(), 'package.json'))
  const twDir = dirname(req.resolve('tailwindcss/package.json'))
  const tw = await import(req.resolve('tailwindcss'))
  const input = `@import "tailwindcss/theme.css" theme(reference inline);@import "tailwindcss/utilities.css";
@theme inline{--color-bg:var(--color-bg);--color-ink:var(--color-ink);--color-muted:var(--color-muted);--color-line:var(--color-line);--color-surface:var(--color-surface)}
@custom-variant hover{@media (hover:hover) and (pointer:fine){&:hover{@slot;}}}`
  const compiler = await tw.compile(input, {
    base: process.cwd(),
    loadStylesheet: async (id: string) => {
      const file = join(twDir, id.replace('tailwindcss/', ''))
      return { path: file, base: dirname(file), content: readFileSync(file, 'utf8') }
    },
  })
  const css = strip(compiler.build([...names].sort()))
  let rules = ''
  let tail = ''
  for (const b of blocks(css)) {
    if (b.head.startsWith(':root')) continue
    if (b.head.startsWith('@property') || b.head.startsWith('@layer')) tail += `${b.head}{${b.body}}`
    else rules += `${b.head}{${b.body}}`
  }
  return `@layer utilities{${rules}}${tail}`
}

const ownDir = join(import.meta.dir, '../../../storefront/src/lib/plain-html/own')
const collectionWriter = join(ownDir, 'collection.ts')
const rsOwnDir = join(import.meta.dir, '../../src/pages/render/own')
/** The rich text body's classes (`richtext-figure`, `richtext-table`...) and the `.rte` wrapper. */
const richtext = (c: string) => c === 'rte' || c.startsWith('richtext-')

const PIECES: Record<string, string> = {
  frame: extract(all, prefixes('section-frame')) + UTIL.frame,
  imageBanner: extract(all, prefixes('image-banner', 'hero-copy', 'btn')),
  blog: extract(all, prefixes('blog-page', 'breadcrumbs', 'section-title', 'article-card', 'pagination')) + UTIL.blog,
  collection:
    extract(
      all,
      prefixes('section-collection', 'page-width', 'collection', 'browse', 'field', 'btn', 'breadcrumbs', 'pagination', 'header__icon-btn', 'h4', 'text-small', 'text-body'),
    ) + (await utilities(collectionWriter)),
  article:
    extract(all, (c) => prefixes('page-width', 'article-page', 'section-title', 'text-caption')(c) || richtext(c)) +
    (await utilities(join(ownDir, 'article.ts'))),
  collections: extract(all, prefixes('section-collection', 'page-width', 'collection', 'collection-list', 'text-body')),
  notFound: extract(all, prefixes('not-found', 'empty-state', 'page-width', 'btn')),
  // Rust only (Next draws these pages with React): the search page's own parts (its listing
  // takes the collection piece too) and the cart, empty or with its lines, code field and summary.
  search:
    extract(all, prefixes('page-width', 'section-title', 'search-page', 'visually-hidden', 'btn', 'h4', 'text-body', 'text-small')) +
    (await utilities(join(rsOwnDir, 'search.rs'))),
  cart:
    extract(
      all,
      prefixes(
        'section-cart', 'page-width', 'cart-page', 'empty-state', 'btn', 'cart-layout', 'cart-items', 'cart-line',
        'cart-summary', 'cart-checkout-bar', 'discount-field', 'field', 'quantity-input', 'free-shipping',
        'text-small', 'text-caption', 'text-body',
      ),
    ) + (await utilities(join(rsOwnDir, 'cart.rs'))),
}

/** Next draws `/search` and `/cart` with React: its plain writers take only the others. */
const RUST_ONLY = new Set(['search', 'cart'])
const NEXT_PIECES = Object.fromEntries(Object.entries(PIECES).filter(([k]) => !RUST_ONLY.has(k)))
const ts = `// Written by apps/storefront-rs/tools/page_parity/gen_own_sections.ts from packages/blocks/src/styles; do not edit.\nexport const OWN_STYLES = ${JSON.stringify(NEXT_PIECES, null, 2)} as const\n`
writeFileSync(join(import.meta.dir, '../../../storefront/src/lib/plain-html/own/styles.generated.ts'), ts)
const rsOut = join(import.meta.dir, '../../src/pages/render/generated')
for (const [k, v] of Object.entries(PIECES)) writeFileSync(join(rsOut, `own-${k}.css`), v)
writeFileSync(join(rsOut, 'own-collection-island.js'), COLLECTION_ISLAND)
// The rich text cases with the bytes the TypeScript writer gives (`own/richtext.rs`'s test).
writeFileSync(
  join(rsOut, 'own-richtext-cases.json'),
  `${JSON.stringify(RICHTEXT_CASES.map((c) => [c, richTextBlockHtml(c, 'rte text-ink')]))}\n`,
)
console.log(Object.fromEntries(Object.entries(PIECES).map(([k, v]) => [k, v.length])))
void dirname

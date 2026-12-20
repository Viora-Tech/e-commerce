/**
 * `bun run check:page-size`: what a few typical storefront pages make a shopper download, and
 * whether it stays under the limit. Reads the source only: no server, no build, some 15 seconds.
 *
 * Each entry of `KINDS` is one kind of file. To add another (scripts), write a `measure(pages)`
 * that answers `[{ name, bytes }]`, compressed, and give it a limit.
 */
import { measureCss } from './css.mjs'
import { PAGES } from './pages.mjs'

const KINDS = [{ kind: 'CSS', limitKb: 80, measure: measureCss }]

const kb = (bytes) => bytes / 1024
let over = 0

for (const { kind, limitKb, measure } of KINDS) {
  console.log(`${kind}, compressed (limit ${limitKb} KB a page)`)
  for (const { name, bytes } of await measure(PAGES)) {
    const tooBig = kb(bytes) > limitKb
    if (tooBig) over += 1
    console.log(`  ${tooBig ? 'OVER' : ' ok '}  ${kb(bytes).toFixed(1).padStart(6)} KB  ${name}`)
  }
}

if (over > 0) {
  console.error(
    `\n${over} page(s) over the limit. New code that every page carries is the usual cause: see "Page stylesheets" in docs/conventions.md.`,
  )
  process.exit(1)
}

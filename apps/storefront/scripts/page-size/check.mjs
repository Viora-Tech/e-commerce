/**
 * `bun run check:page-size`: what a few typical storefront pages make a shopper download, and
 * whether it stays under the limit. No server, some 15 seconds.
 *
 * The CSS is read from the source as it is now. The scripts are read from the last production
 * build on this computer, if there is one; the release's image build checks them every time.
 */
import { measureCss } from './css.mjs'
import { measureJs, reportJs } from './js.mjs'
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

const scripts = measureJs()
if (scripts) {
  console.log(
    `\nScripts on first load, compressed (build of ${scripts.builtAt.toLocaleString('en-IN')})`,
  )
  over += reportJs(scripts)
} else console.log('\nScripts: no production build here, so they are checked in the release build.')

if (over > 0) {
  console.error(
    `\n${over} page(s) over the limit. New code that every page carries is the usual cause: see "Page stylesheets" and "Page scripts" in docs/conventions.md.`,
  )
  process.exit(1)
}

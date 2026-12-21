/**
 * The scripts a page downloads before its own sections, from a production build's `.next`: the
 * files every page loads (`rootMainFiles`) and those of the route's layouts and page. What a page
 * fetches later (`import()`, a section's own part) is not counted. Answers `null` without a build.
 *
 * On its own (`node scripts/page-size/js.mjs`, the Dockerfile's step after `next build`) it prints
 * the pages and fails when one is over its limit.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'

const NEXT = fileURLToPath(new URL('../../.next', import.meta.url))
const SHOP = '-s/[storeId]'

/** Some 15% above what each page was on 20 Dec 2026, in KB compressed. */
export const JS_PAGES = [
  { name: 'home', route: SHOP, limitKb: 245 },
  { name: 'collection', route: `${SHOP}/collections/[handle]`, limitKb: 255 },
  { name: 'product', route: `${SHOP}/products/[handle]`, limitKb: 265 },
  { name: 'cart', route: `${SHOP}/cart`, limitKb: 250 },
  { name: 'checkout', route: `${SHOP}/checkout`, limitKb: 440 },
]

/** The route's entry files: its manifest is a script that fills `globalThis.__RSC_MANIFEST`. */
function entryFiles(route) {
  const path = join(NEXT, 'server/app', route, 'page_client-reference-manifest.js')
  if (!existsSync(path)) throw new Error(`the build has no page "${route}"; update JS_PAGES`)
  const scope = {}
  vm.runInNewContext(readFileSync(path, 'utf8'), { globalThis: scope })
  const manifest = Object.values(scope.__RSC_MANIFEST ?? {})[0]
  if (!manifest?.entryJSFiles) throw new Error(`cannot read the file list of "${route}"`)
  return Object.values(manifest.entryJSFiles).flat()
}

export function measureJs() {
  const buildManifest = join(NEXT, 'build-manifest.json')
  if (!existsSync(join(NEXT, 'BUILD_ID')) || !existsSync(buildManifest)) return null
  const { rootMainFiles } = JSON.parse(readFileSync(buildManifest, 'utf8'))
  const sizes = new Map()
  const size = (file) => {
    if (!sizes.has(file)) sizes.set(file, gzipSync(readFileSync(join(NEXT, file))).length)
    return sizes.get(file)
  }
  return {
    builtAt: statSync(join(NEXT, 'BUILD_ID')).mtime,
    pages: JS_PAGES.map(({ name, route, limitKb }) => ({
      name,
      limitKb,
      bytes: [...new Set([...rootMainFiles, ...entryFiles(route)])].reduce(
        (sum, file) => sum + size(file),
        0,
      ),
    })),
  }
}

/** Prints the pages; answers how many are over their limit. */
export function reportJs({ pages }) {
  let over = 0
  for (const { name, bytes, limitKb } of pages) {
    const kb = bytes / 1024
    if (kb > limitKb) over += 1
    const mark = kb > limitKb ? 'OVER' : ' ok '
    console.log(`  ${mark}  ${kb.toFixed(1).padStart(6)} KB of ${limitKb}  ${name}`)
  }
  return over
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const measured = measureJs()
  if (!measured) throw new Error('no production build in apps/storefront/.next')
  console.log('Scripts on first load, compressed')
  if (reportJs(measured) > 0) {
    console.error('\nOver the limit: see "Page scripts" in docs/conventions.md.')
    process.exit(1)
  }
}

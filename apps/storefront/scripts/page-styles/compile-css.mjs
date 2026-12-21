/**
 * The storefront's whole stylesheet, compiled once outside Next: `globals.css` (Tailwind, the
 * shared section files) and after it the section files of `sections.css`, minified the way Next
 * builds a stylesheet (lightningcss, the same browser targets). Every page's own stylesheet is a
 * filtered copy of this one, in this order (`build.mjs`).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const APP = join(ROOT, 'apps/storefront')
const STYLES = join(ROOT, 'packages/blocks/src/styles')

const fromApp = createRequire(join(APP, 'package.json'))
const tailwindEntry = fromApp.resolve('@tailwindcss/postcss')
const fromTailwind = createRequire(tailwindEntry)
/** The PostCSS and Lightning CSS the app's Tailwind runs on (not dependencies of ours). */
export const postcss = fromTailwind('postcss')
const { transform } = createRequire(fromTailwind.resolve('@tailwindcss/node'))('lightningcss')

// Next's default browser targets (chrome/edge/firefox 111, safari 16.4), as lightningcss numbers.
const v = (major, minor = 0) => (major << 16) | (minor << 8)
const targets = { chrome: v(111), edge: v(111), firefox: v(111), safari: v(16, 4) }

/** The section files sections.css imports, in order, as one text. */
function sectionStyles() {
  const list = readFileSync(join(STYLES, 'sections.css'), 'utf8')
  return [...list.matchAll(/@import "\.\/([^"]+\.css)";/g)]
    .map((m) => readFileSync(join(STYLES, m[1]), 'utf8'))
    .join('\n')
}

const minify = (name, css) =>
  transform({ filename: name, code: Buffer.from(css), minify: true, targets }).code.toString()

/** A stylesheet of `src/app` run through Tailwind: `globals.css`, the bare 404's. */
async function compileEntry(name) {
  const { default: tailwind } = await import(pathToFileURL(tailwindEntry).href)
  const from = join(APP, 'src/app', name)
  // Tailwind looks for class names from `base`, as it does when Next runs it in the app's folder.
  const plugin = tailwind({ base: APP, optimize: false })
  const built = await postcss([plugin]).process(readFileSync(from, 'utf8'), { from })
  return minify(name, built.css)
}

/**
 * The stylesheet in its two parts, minified: what every page may use, and after it the section
 * files an imported theme's page gets only when it shows one of our sections
 * (`needsSectionFiles` in `src/lib/page-styles/sections.ts`). And the bare 404's own, whole.
 */
export async function compileCss() {
  return {
    shared: await compileEntry('globals.css'),
    sections: minify('sections.css', sectionStyles()),
    bare: await compileEntry('bare-404.css'),
  }
}

/**
 * Bundles the render step (render.ts, with money.ts and storage.ts and everything they import) into
 * one file for the worker-rs image (apps/worker-rs/Dockerfile), which then ships a pinned Bun binary
 * and this file instead of the repo and its node_modules:
 *
 *   bun --no-env-file apps/worker-rs/render/build.ts <outdir>     -> <outdir>/render.js
 *
 * `bun render.js` reads the same JSON lines on stdin as `bun render.ts` (src/render.rs: RENDER_SCRIPT).
 * Parity with the script: tools/render-parity.ts.
 *
 * Package names imported by the render step's own files resolve as apps/worker resolves them (the
 * render step runs the TS worker's code, and render/ has no package.json of its own). Every other
 * import resolves normally. Two things stay files beside the bundle: invoice PDF fonts (the image
 * copies packages/invoices/fonts and sets INVOICE_FONTS_DIR) and sharp (images: media uploads,
 * imports, social pictures), left external and copied as node_modules/sharp with its packages.
 *
 * A single executable (`bun build --compile`) was tried first: an executable cannot load a package
 * from disk (sharp's native addon and libvips must stay files), so Bun + bundle it is. Same size.
 */
import { cpSync, existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { BunPlugin } from 'bun'

const RENDER_DIR = resolve(import.meta.dir)
const WORKER_DIR = resolve(RENDER_DIR, '../../worker')
/** The sharp the image code uses (packages/core/src/media), with its packages. */
const SHARP_FROM = resolve(RENDER_DIR, '../../../packages/core')

/** Bare imports of render/*.ts resolved from apps/worker (its dependencies are the render step's). */
export const renderDeps: BunPlugin = {
  name: 'render-deps',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (!args.importer || dirname(resolve(args.importer)) !== RENDER_DIR) return undefined
      if (args.path.startsWith('node:') || args.path === 'bun') return undefined
      return { path: Bun.resolveSync(args.path, WORKER_DIR) }
    })
  },
}

/**
 * pdfkit (under @react-pdf/renderer: invoice, contract and purchase order PDFs) loads its 14
 * standard fonts with `createRequire(import.meta.url)('#standard-fonts/<name>')`, a call the bundler
 * cannot follow, so a plain bundle fails on the first PDF ("Cannot find module
 * '#standard-fonts/Helvetica'", apps/worker/Dockerfile). The fonts are JS modules (package.json
 * `imports`), so the calls become plain `require('#standard-fonts/<name>')` and get bundled.
 */
export const pdfkitFonts: BunPlugin = {
  name: 'pdfkit-standard-fonts',
  setup(build) {
    build.onLoad({ filter: /[\\/]pdfkit[\\/]js[\\/]pdfkit\.node\.mjs$/ }, async (args) => {
      const source = await Bun.file(args.path).text()
      const contents = source.replaceAll("require$1('#standard-fonts/", "require('#standard-fonts/")
      const left = (contents.match(/#standard-fonts\//g) ?? []).length
      const fixed = (contents.match(/require\('#standard-fonts\//g) ?? []).length
      if (fixed === 0 || left !== fixed)
        throw new Error(
          `pdfkit changed how it loads its standard fonts (${fixed}/${left}): check render/build.ts`,
        )
      return { contents, loader: 'js' }
    })
  },
}

export async function buildRender(outdir: string, plugins: BunPlugin[] = []) {
  const out = await Bun.build({
    entrypoints: [join(RENDER_DIR, 'render.ts')],
    target: 'bun',
    // Same output as the script: no minifying, so stack traces in the worker log stay readable.
    minify: false,
    sourcemap: 'none',
    plugins: [...plugins, renderDeps, pdfkitFonts],
    // sharp loads its native addon and libvips by computed paths, which a bundle cannot hold: it
    // stays a package, copied beside the bundle (node_modules/sharp + its @img/* and deps).
    external: ['sharp'],
    outdir,
    naming: 'render.js',
  })
  if (!out.success) {
    for (const log of out.logs) console.error(log)
    throw new Error('render step build failed')
  }
  return out
}

/** The folder holding `name`'s package.json, looked up from `from` as Node does (links followed). */
function packageDir(name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const hit = join(dir, 'node_modules', name)
    if (existsSync(join(hit, 'package.json'))) return hit
    if (dirname(dir) === dir) throw new Error(`${name} not found from ${from}`)
  }
}

/**
 * Copies sharp and every package it needs at run time (dependencies, and the optional ones this
 * platform installed: @img/sharp-<platform> and its libvips) into `<outdir>/node_modules`, links
 * replaced by files. Returns the package names copied.
 */
export function copySharp(outdir: string): string[] {
  const copied: string[] = []
  // bun installs sharp's Linux builds for both C libraries; only this system's one can load.
  const glibc =
    process.platform === 'linux' &&
    Boolean(
      (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } })?.header
        ?.glibcVersionRuntime,
    )
  const otherLibc = process.platform !== 'linux' ? null : glibc ? /linuxmusl-/ : /linux-(?!.*musl)/
  const walk = (name: string, from: string, optional: boolean) => {
    if (copied.includes(name)) return
    if (optional && otherLibc?.test(name)) return
    let dir: string
    try {
      dir = packageDir(name, from)
    } catch (err) {
      if (optional) return
      throw err
    }
    copied.push(name)
    cpSync(dir, join(outdir, 'node_modules', name), { recursive: true, dereference: true })
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >
    // Resolve the package's own needs from where it really sits (the store folder in bun's layout).
    const real = realpathSync(dir)
    for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, real, false)
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) walk(dep, real, true)
  }
  walk('sharp', SHARP_FROM, false)
  return copied
}

if (import.meta.main) {
  const [outdir] = process.argv.slice(2)
  if (!outdir) throw new Error('usage: build.ts <outdir>')
  const out = await buildRender(resolve(outdir))
  for (const o of out.outputs) console.log(`render step built: ${o.path} (${o.size} bytes)`)
  console.log(`beside it in node_modules: ${copySharp(resolve(outdir)).join(', ')}`)
}

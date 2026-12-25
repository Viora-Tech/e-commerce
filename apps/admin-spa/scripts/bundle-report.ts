/**
 * What the built SPA sends: total size, and the JS + CSS each moved page needs on a first visit
 * (entry chunk, the route's own chunk, and every chunk they import statically), raw and gzip.
 * Reads dist/.vite/manifest.json, so run `bun run build` first. Usage: `bun scripts/bundle-report.ts`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

type Chunk = { file: string; src?: string; isEntry?: boolean; imports?: string[]; css?: string[] }

const dist = path.resolve(import.meta.dir, '../dist')
const manifest = JSON.parse(readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8')) as Record<
  string,
  Chunk
>
const kb = (n: number) => `${(n / 1024).toFixed(0)} kB`
const size = (file: string) => {
  const buf = readFileSync(path.join(dist, file))
  return { raw: buf.length, gzip: gzipSync(buf).length }
}

/** Files a chunk needs before it can run: itself, its CSS, and its static imports, recursively. */
function closure(key: string, seen = new Set<string>()): Set<string> {
  const chunk = manifest[key]
  if (!chunk || seen.has(chunk.file)) return seen
  seen.add(chunk.file)
  for (const css of chunk.css ?? []) seen.add(css)
  for (const dep of chunk.imports ?? []) closure(dep, seen)
  return seen
}

const entryKey = Object.keys(manifest).find((k) => manifest[k]?.isEntry) as string
const split = (route: string) => `src/routes/${route}.ts?tsr-split=component`

/** Each page: the entry (router, providers, route loaders) + the shell layout + its own chunk. */
const pages: Record<string, string[]> = {
  'Shell only (sidebar, top bar)': [entryKey, split('_admin')],
  'Orders list': [entryKey, split('_admin'), split('_admin/orders/index')],
  'Order detail': [entryKey, split('_admin'), split('_admin/orders/$id/index')],
  'Create order': [entryKey, split('_admin'), split('_admin/orders/drafts/new')],
  Shipments: [entryKey, split('_admin'), split('_admin/orders/shipments/index')],
  Products: [entryKey, split('_admin'), split('_admin/products/index')],
  'Product page': [entryKey, split('_admin'), split('_admin/products/$id/index')],
  Inventory: [entryKey, split('_admin'), split('_admin/stock/inventory')],
}

let total = { raw: 0, gzip: 0 }
let files = 0
const walk = (dir: string) => {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(js|css)$/.test(f)) {
      const s = size(path.relative(dist, p))
      total = { raw: total.raw + s.raw, gzip: total.gzip + s.gzip }
      files += 1
    }
  }
}
walk(path.join(dist, 'assets'))
console.log(`All JS + CSS: ${files} files, ${kb(total.raw)} (${kb(total.gzip)} gzip)`)

for (const [label, keys] of Object.entries(pages)) {
  const set = new Set<string>()
  for (const k of keys) closure(k, set)
  let raw = 0
  let gz = 0
  for (const f of set) {
    const one = size(f)
    raw += one.raw
    gz += one.gzip
  }
  console.log(`${label}: ${set.size} files, ${kb(raw)} (${kb(gz)} gzip)`)
}

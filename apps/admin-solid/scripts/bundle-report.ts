/**
 * What the built Solid admin sends: total size, and the JS + CSS each page needs on a first
 * visit (entry, the shell chunk, the page's chunk and their static imports), raw and gzip.
 * Same method as apps/admin-spa/scripts/bundle-report.ts, so the two can be compared.
 * Reads dist/.vite/manifest.json: run `bun run build` first. Usage: `bun scripts/bundle-report.ts`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

type Chunk = { file: string; isEntry?: boolean; imports?: string[]; css?: string[] }

const dist = path.resolve(import.meta.dir, '../dist')
const manifest = JSON.parse(readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8')) as Record<string, Chunk>
const kb = (n: number) => `${(n / 1024).toFixed(0)} kB`
const size = (file: string) => {
  const buf = readFileSync(path.join(dist, file))
  return { raw: buf.length, gzip: gzipSync(buf).length }
}

function closure(key: string, seen = new Set<string>()): Set<string> {
  const chunk = manifest[key]
  if (!chunk || seen.has(chunk.file)) return seen
  seen.add(chunk.file)
  for (const css of chunk.css ?? []) seen.add(css)
  for (const dep of chunk.imports ?? []) closure(dep, seen)
  return seen
}

const entryKey = Object.keys(manifest).find((k) => manifest[k]?.isEntry) as string
const shell = 'src/shell/admin-frame.tsx'
const pages: Record<string, string[]> = {
  'Shell only (sidebar, top bar)': [entryKey, shell],
  'Orders list': [entryKey, shell, 'src/orders/orders-page.tsx'],
  'Order detail': [entryKey, shell, 'src/orders/order-page.tsx'],
  'Sign-in': [entryKey, 'src/pages/login.tsx'],
}

let total = { raw: 0, gzip: 0 }
let files = 0
for (const f of readdirSync(path.join(dist, 'assets'))) {
  if (!/\.(js|css)$/.test(f)) continue
  const s = size(path.join('assets', f))
  total = { raw: total.raw + s.raw, gzip: total.gzip + s.gzip }
  files += 1
}
console.log(`All JS + CSS: ${files} files, ${kb(total.raw)} (${kb(total.gzip)} gzip)`)
for (const [name, keys] of Object.entries(pages)) {
  const all = new Set<string>()
  for (const k of keys) {
    if (!manifest[k]) throw new Error(`not in manifest: ${k}`)
    closure(k, all)
  }
  let sum = { raw: 0, gzip: 0 }
  for (const f of all) {
    const s = size(f)
    sum = { raw: sum.raw + s.raw, gzip: sum.gzip + s.gzip }
  }
  console.log(`${name}: ${all.size} files, ${kb(sum.raw)} (${kb(sum.gzip)} gzip)`)
}

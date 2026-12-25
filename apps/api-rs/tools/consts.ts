/**
 * Writes exported constants (default templates, lists, default settings) as JSON for Rust, so a
 * port reads the same values TS uses instead of a hand copy that drifts.
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/consts.ts <module> <export> <name>
 *   e.g. bun --no-env-file ../../apps/api-rs/tools/consts.ts @commerce/core DEFAULT_TEMPLATES document_templates
 * Rust reads it with `konst!("document_templates")` (src/procs/zparse.rs). Functions, Dates,
 * undefined and other values JSON cannot hold are refused, never silently dropped.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api/')
const [modName, exportName, outName] = process.argv.slice(2)
if (!modName || !exportName || !outName) throw new Error('usage: consts.ts <module> <export> <name>')
// Load the router first: plugin packages import each other through commerce.config in that order.
await import('../../../packages/api/src/routers/_app')
const mod = (await import(Bun.resolveSync(modName, API_DIR))) as Record<string, unknown>
if (!(exportName in mod)) throw new Error(`${exportName} is not exported from ${modName}`)
const value = mod[exportName]

function check(v: unknown, path: string): void {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`${path}: ${v} has no JSON form`)
    return
  }
  if (Array.isArray(v)) return v.forEach((x, i) => check(x, `${path}[${i}]`))
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) check(x, `${path}.${k}`)
    return
  }
  throw new Error(`${path}: ${typeof v} has no JSON form`)
}
check(value, exportName)
const dir = join(import.meta.dir, '../src/procs/consts')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${outName}.json`), `${JSON.stringify(value)}\n`)
console.log(`wrote src/procs/consts/${outName}.json`)

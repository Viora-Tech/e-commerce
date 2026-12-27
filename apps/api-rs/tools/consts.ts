/**
 * Writes exported constants (default templates, lists, default settings) as JSON for Rust, so a
 * port reads the same values TS uses instead of a hand copy that drifts.
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/consts.ts <module> <export> <name>
 *   e.g. bun --no-env-file ../../apps/api-rs/tools/consts.ts @commerce/core DEFAULT_TEMPLATES document_templates
 * `--eval '<js>'` instead of an export name writes what the expression gives, with the module's
 * exports as `m` and `await load('<module>')` for another (a table of a function's answers: `Object.fromEntries(m.IDS.map((id) => [id, m.f(id)]))`).
 *   bun --no-env-file ../../apps/api-rs/tools/consts.ts <module> --eval '<js>' <name>
 * Rust reads it with `konst!("document_templates")` (src/procs/zparse.rs). Functions, Dates,
 * undefined and other values JSON cannot hold are refused, never silently dropped.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api/')
const [modName, exportName, outName0] = process.argv.slice(2)
const outName = outName0
if (!modName || !exportName || !outName) throw new Error('usage: consts.ts <module> <export> <name>')
// Load the router first: plugin packages import each other through commerce.config in that order.
await import('../../../packages/api/src/routers/_app')
const mod = (await import(Bun.resolveSync(modName, API_DIR))) as Record<string, unknown>
const evalExpr = exportName === '--eval' ? (process.argv[4] ?? '') : null
const outFile = evalExpr === null ? outName : process.argv[5]
if (evalExpr === null && !(exportName in mod)) throw new Error(`${exportName} is not exported from ${modName}`)
// `load('<module>')` in the expression imports another module the same way, for tables that join two.
const load = (name: string) => import(Bun.resolveSync(name, API_DIR))
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
const value = evalExpr === null ? mod[exportName] : await new AsyncFunction('m', 'load', `return (${evalExpr})`)(mod, load)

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
check(value, evalExpr === null ? exportName : 'value')
const dir = join(import.meta.dir, '../src/procs/consts')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${outFile}.json`), `${JSON.stringify(value)}\n`)
console.log(`wrote src/procs/consts/${outFile}.json`)

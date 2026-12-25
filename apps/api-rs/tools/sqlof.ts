/**
 * Writes a Drizzle `sql` fragment that TS code builds (e.g. core's `mediaUseCount`) as plain SQL to
 * `src/procs/sql/<name>.sql`, for `include_str!`, so Rust runs the very text TS runs.
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/sqlof.ts <module> <export> <name>
 *   e.g. bun ../../apps/api-rs/tools/sqlof.ts ../core/src/media/references.ts mediaUseCount media_use_count
 *
 * Constant bind parameters are written in as literals; anything else refuses.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [modName, exportName, outName] = process.argv.slice(2)
if (!modName || !exportName || !outName) throw new Error('usage: sqlof.ts <module> <export> <name>')
const API_DIR = join(import.meta.dir, '../../../packages/api/')
await import('../../../packages/api/src/routers/_app')
const mod = (await import(Bun.resolveSync(modName, API_DIR))) as Record<string, unknown>
const { PgDialect } = (await import(Bun.resolveSync('drizzle-orm/pg-core', API_DIR))) as { PgDialect: new () => { sqlToQuery: (s: unknown) => { sql: string; params: unknown[] } } }
// `=<js>`: an expression over `mod` that returns the SQL text, for a fragment the module builds
// but does not export (keep it a copy of the TS template, with the module's own constants).
const q = exportName.startsWith('=')
  ? { sql: String(new Function('mod', `return (${exportName.slice(1)})`)(mod)), params: [] as unknown[] }
  : (() => {
      const fragment = mod[exportName]
      if (!fragment) throw new Error(`${exportName} not exported by ${modName}`)
      return new PgDialect().sqlToQuery(fragment)
    })()
// Constants the code bakes in ('cancelled', false, 3) become SQL literals; anything else refuses.
const literal = (v: unknown): string => {
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  throw new Error(`${exportName} has a bind parameter that is not a constant: ${JSON.stringify(v)}`)
}
for (let n = q.params.length; n >= 1; n--) q.sql = q.sql.replaceAll(`$${n}`, literal(q.params[n - 1]))
const dir = join(import.meta.dir, '../src/procs/sql')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${outName}.sql`), `${q.sql}\n`)
console.log(`wrote src/procs/sql/${outName}.sql (${q.sql.length} chars)`)

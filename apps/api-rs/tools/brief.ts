/**
 * Porting brief: everything needed to write a procedure's Rust copy in one print, per path:
 * its guard, its input as JSON Schema (from the Zod schema), its handler and the functions it
 * calls two levels down (source text), and with --sql the statements TS sends for each sample
 * input plus its answer (via sqlcall.ts).
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/brief.ts blog.blogs blog.posts [--sql]
 *   cd packages/api && bun ../../apps/api-rs/tools/brief.ts --area blog [--sql]
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { routerProcedures } from '../../../packages/api/src/mcp/action-catalogue'
import { appRouter } from '../../../packages/api/src/routers/_app'
import { reach } from './buckets'

const args = process.argv.slice(2)
const sql = args.includes('--sql')
const area = args.includes('--area') ? args[args.indexOf('--area') + 1] : null
const wanted = new Set(args.filter((a) => !a.startsWith('--') && a !== area))
const buckets = readFileSync(join(import.meta.dir, '../docs/port-buckets.md'), 'utf8')
const inBucket = (p: string) => /simple read|shared service/.test(buckets.split(`\`${p}\``)[0]?.split('\n## ').at(-1) ?? '')

for (const { path, procedure } of routerProcedures(appRouter)) {
  if (area ? !(path.startsWith(`${area}.`) && inBucket(path)) : !wanted.has(path)) continue
  const d = (procedure as unknown as { '~orpc': { handler: unknown; inputSchema?: z.ZodType } })['~orpc']
  const handler = String(d.handler)
  let schema = 'none'
  try {
    schema = d.inputSchema ? JSON.stringify(z.toJSONSchema(d.inputSchema, { unrepresentable: 'any', io: 'input' })) : 'none'
  } catch (e) {
    schema = `(not representable: ${(e as Error).message})`
  }
  console.log(`\n==================== ${path}\nINPUT ${schema}\nHANDLER ${handler}`)
  const file = /\| `[^`]+` \|/.test('') ? '' : (buckets.split(`\`${path}\` | `)[1]?.split(' |')[0] ?? '')
  for (const b of reach(handler, 2, new Set(), file ? `routers/${file}` : undefined)) console.log(`---- ${b.trim()}`)
  if (sql) {
    const p = Bun.spawnSync(['bun', join(import.meta.dir, 'sqlcall.ts'), path, '{}'], { env: { ...process.env, SHOW_OUT: '1' } })
    const out = p.stdout.toString().replace(/\x1b\[[0-9;]*m/g, '')
    const own = out.slice(out.indexOf('role_permission') >= 0 ? out.indexOf('\n\n', out.indexOf('role_permission')) : 0)
    console.log(`SQL+OUT ${own.slice(0, 8000)}${p.stderr.toString().slice(0, 800)}`)
  }
}

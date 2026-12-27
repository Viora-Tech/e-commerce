/**
 * Zod programs for procedure INPUTS (writes): for each `path=name` writes
 * `src/procs/zod/in_<name>.json` with `tools/zod.ts`, from the procedure's own `.input()` schema,
 * so a Rust write parses its input exactly like oRPC does (trim, defaults, regex, refine). A
 * value Zod refuses → the Rust write hands the call back and TS answers with its own 400.
 *
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/zod_input.ts blog.create=blog_create ...
 *
 * Each schema goes through a tiny generated module (scratch dir) that exports the procedure's
 * input schema, so zod.ts reads it like any exported schema. One bun process per schema.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pairs = process.argv.slice(2).map((a) => a.split('=') as [string, string])
const dir = join(process.env.ZOD_INPUT_TMP ?? tmpdir(), 'api-rs-zod-input')
mkdirSync(dir, { recursive: true })
const root = join(import.meta.dir, '../../..').replaceAll('\\', '/')
let failed = 0
for (const [path, name] of pairs) {
  const file = join(dir, `in_${name}.ts`)
  writeFileSync(
    file,
    `import { procedureAt } from '${root}/packages/api/src/mcp/action-catalogue'
import { appRouter } from '${root}/packages/api/src/routers/_app'
const p = procedureAt(appRouter, ${JSON.stringify(path)}) as unknown as { '~orpc': { inputSchema?: unknown } } | undefined
if (!p) throw new Error('no procedure ${path}')
export const S = p['~orpc'].inputSchema
`,
  )
  const r = Bun.spawnSync(['bun', '--no-env-file', join(import.meta.dir, 'zod.ts'), file.replaceAll('\\', '/'), 'S', `in_${name}`], {
    cwd: join(import.meta.dir, '../../../packages/api'),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = `${r.stdout.toString()}${r.stderr.toString()}`.trim()
  if (r.exitCode !== 0) failed++
  console.log(`== ${path} -> in_${name} (${r.exitCode})\n${out.split('\n').filter((l) => !/^default:/.test(l)).join('\n')}`)
}
process.exit(failed ? 1 : 0)

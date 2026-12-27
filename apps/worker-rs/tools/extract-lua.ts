/**
 * Copies BullMQ's own Lua scripts (already include-resolved, from the installed bullmq) into
 * ../lua so the Rust worker runs byte-for-byte the scripts the TS worker runs.
 * Run from the repo root: bun apps/worker-rs/tools/extract-lua.ts
 * `--check` fails when the copies differ from the installed bullmq (after a bullmq upgrade).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(join(import.meta.dir, '../../../packages/queue/package.json'))
const pkgDir = dirname(require.resolve('bullmq/package.json'))
const version: string = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version
const scripts = require(join(pkgDir, 'dist/cjs/scripts/index.js')) as Record<
  string,
  { name: string; content: string; keys: number }
>
const NEEDED = [
  'moveToActive',
  'moveToFinished',
  'moveToDelayed',
  'retryJob',
  'extendLock',
  'extendLocks',
  'moveStalledJobsToWait',
  'updateJobScheduler',
  'addStandardJob',
  'addDelayedJob',
  'addPrioritizedJob',
  'addJobScheduler',
  'removeJobScheduler',
  'getJobScheduler',
]
const out = join(import.meta.dir, '../lua')
const check = process.argv.includes('--check')
let bad = 0
const manifest: Record<string, number> = {}
for (const name of NEEDED) {
  const s = scripts[name]
  if (!s) throw new Error(`bullmq ${version} has no script ${name}`)
  manifest[name] = s.keys
  const file = join(out, `${name}.lua`)
  if (check) {
    if (readFileSync(file, 'utf8') !== s.content) {
      console.error(`differs: ${name}`)
      bad++
    }
  } else writeFileSync(file, s.content)
}
const meta = `${JSON.stringify({ bullmq: version, keys: manifest }, null, 2)}\n`
if (check) {
  if (readFileSync(join(out, 'manifest.json'), 'utf8') !== meta) bad++
  if (bad) process.exit(1)
  console.log(`lua copies match bullmq ${version}`)
} else {
  writeFileSync(join(out, 'manifest.json'), meta)
  console.log(`wrote ${NEEDED.length} scripts from bullmq ${version}`)
}

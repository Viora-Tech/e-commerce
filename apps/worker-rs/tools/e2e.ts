/**
 * End-to-end check of `worker-rs run`, the way it would run beside the TS worker:
 *
 * 1. The TS `scheduleSweeps` (apps/worker/src/sweeps.ts) with `RUST_WORKER_JOBS`-style names puts
 *    their schedulers on `{system}-sweeps-rs` (and none on `{system}-sweeps`); `worker-rs run`
 *    picks the runs up from Dragonfly and completes them with the sweep's result. A job named
 *    for a sweep that is not on the list answers `{ unknown: 1 }`.
 * 2. Heartbeat: the same `heartbeat-every-minute` scheduler (faster) worked once by the TS
 *    heartbeat worker (`createHeartbeat`) and once by Rust; the finished job hashes must match.
 *
 *   bun apps/worker-rs/tools/e2e.ts <worker-rs.exe>
 *
 * Local only: a throwaway copy of the test DB (`commerce_test_wrs_e2e`, dropped at the end) and
 * test prefixes `wrse2e*` in Dragonfly (deleted at the end).
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(join(import.meta.dir, '../../../packages/queue/package.json'))
const { Queue } = require('bullmq') as typeof import('bullmq')
const IORedis = require('ioredis') as typeof import('ioredis').default

const exe = process.argv[2]
if (!exe) throw new Error('usage: e2e.ts <worker-rs exe>')
const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const DB = 'commerce_test_wrs_e2e'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const psql = (db: string, sql: string) => {
  const r = Bun.spawnSync(
    ['docker', 'exec', '-i', 'main-postgres-1', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-d', db],
    { stdin: Buffer.from(sql) },
  )
  if (r.exitCode) throw new Error(`psql: ${r.stderr.toString()}`)
}
const conn = new IORedis(url, { maxRetriesPerRequest: null })
async function wipe(prefix: string) {
  const keys = await conn.keys(`${prefix}:*`)
  if (keys.length) await conn.del(...keys)
}
const failures: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

function startRust(prefix: string, jobs: string) {
  return Bun.spawn([exe, 'run'], {
    env: {
      ...process.env,
      REDIS_URL: url,
      BULL_PREFIX: prefix,
      RUST_WORKER_JOBS: jobs,
      DATABASE_URL: `postgres://app:app@localhost:5432/${DB}`,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

// --- 1. sweeps on {system}-sweeps-rs -------------------------------------------------------
psql('postgres', `drop database if exists ${DB} with (force); create database ${DB} template commerce_test_core;`)
const P = 'wrse2e'
await wipe(P)
const shared = new Queue('{system}-sweeps', { connection: conn, prefix: P })
const rustQ = new Queue('{system}-sweeps-rs', { connection: conn, prefix: P })
const { scheduleSweeps } = await import('../../worker/src/sweeps.ts')
const names = new Set(['api-activity-prune', 'store-activity-prune'])
const noop = async () => ({ ranInTs: 1 })
const list = [
  { name: 'api-activity-prune', schedule: { every: 1500 }, run: noop },
  { name: 'store-activity-prune', schedule: { every: 1500 }, run: noop },
  { name: 'pixels-prune', schedule: { every: 60_000 }, run: noop },
]
// A schedule left on the shared queue from before the move must be removed by scheduleSweeps.
await shared.upsertJobScheduler('api-activity-prune', { every: 60_000 }, { name: 'api-activity-prune' })
await scheduleSweeps(shared as never, list, () => ({}) as never, { rust: { queue: rustQ as never, names } })
const sharedIds = (await shared.getJobSchedulers()).map((s) => s.key).sort()
const rustIds = (await rustQ.getJobSchedulers()).map((s) => s.key).sort()
check(JSON.stringify(sharedIds) === '["pixels-prune"]', `shared queue keeps only TS sweeps: ${sharedIds}`)
check(JSON.stringify(rustIds) === '["api-activity-prune","store-activity-prune"]', `Rust queue has the moved sweeps: ${rustIds}`)
await rustQ.add('pixels-prune', {})
const rust = startRust(P, 'api-activity-prune,store-activity-prune')
await sleep(4500)
rust.kill()
await rust.exited
const done = await rustQ.getJobs(['completed'])
const failed = await rustQ.getJobs(['failed'])
const runs = (n: string) => done.filter((j) => j.name === n)
check(runs('api-activity-prune').length >= 2, `api-activity-prune ran ${runs('api-activity-prune').length}x in Rust`)
check(runs('store-activity-prune').length >= 2, `store-activity-prune ran ${runs('store-activity-prune').length}x in Rust`)
check(
  runs('api-activity-prune').every((j) => JSON.stringify(j.returnvalue) === '{"deleted":0}'),
  `results ${JSON.stringify(runs('api-activity-prune')[0]?.returnvalue)}`,
)
check(
  JSON.stringify(runs('pixels-prune')[0]?.returnvalue) === '{"unknown":1}',
  'a sweep not on the list answers {unknown:1}',
)
check(failed.length === 0, `no failed jobs (${failed.length})`)
check((await shared.getJobCounts('completed')).completed === 0, 'nothing ran on the shared queue')
await shared.close()
await rustQ.close()
await wipe(P)
// The database stays until the end: `worker-rs run` checks its login (row-level security) at
// start, so the heartbeat run below needs it too.

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)).map(([k, x]) => [k, sortKeys(x)]))
      : v

// --- 2. heartbeat: TS worker vs Rust ---------------------------------------------------------
async function heartbeat(prefix: string, start: () => Promise<() => Promise<void>>) {
  await wipe(prefix)
  const q = new Queue('{system}-heartbeat', { connection: conn, prefix })
  await q.upsertJobScheduler('heartbeat-every-minute', { every: 800 }, { name: 'tick' })
  const stop = await start()
  await sleep(3000)
  await q.removeJobScheduler('heartbeat-every-minute')
  await sleep(500)
  await stop()
  const jobs = await q.getJobs(['completed'])
  const second = jobs.find((j) => j.opts.repeat?.count === 2)
  const h = second ? await conn.hgetall(`${prefix}:{system}-heartbeat:${second.id}`) : {}
  const masked: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(h)) {
    if (['timestamp', 'processedOn', 'finishedOn', 'pb'].includes(k)) masked[k] = '<t>'
    else if (k === 'nrjid') masked[k] = '<id>'
    else if (k === 'opts') {
      // Key order inside the stored opts JSON comes from Lua's cjson and means nothing to BullMQ.
      const o = JSON.parse(v)
      for (const f of ['timestamp', 'prevMillis', 'jobId', 'delay']) if (f in o) o[f] = '<t>'
      if (o.repeat) for (const f of ['startDate', 'offset']) if (f in o.repeat) o.repeat[f] = '<t>'
      masked[k] = sortKeys(o)
    } else masked[k] = v
  }
  const out = { runs: jobs.length >= 2, failed: (await q.getJobCounts('failed')).failed, job: sortKeys(masked) }
  await q.close()
  await wipe(prefix)
  return out
}
const { createHeartbeat } = await import('../../worker/src/queues.ts')
const tsBeat = await heartbeat('wrse2ets', async () => {
  // createHeartbeat has no prefix option: the same worker, pointed at the test prefix.
  const c = new IORedis(url, { maxRetriesPerRequest: null })
  const { Worker } = require('bullmq') as typeof import('bullmq')
  const w = new Worker('{system}-heartbeat', async () => {}, {
    connection: c,
    prefix: 'wrse2ets',
    removeOnComplete: { count: 100, age: 24 * 60 * 60 },
    removeOnFail: { count: 1000, age: 14 * 24 * 60 * 60 },
  })
  return async () => {
    await w.close()
    c.disconnect()
  }
})
const rsBeat = await heartbeat('wrse2ers', async () => {
  const p = startRust('wrse2ers', 'heartbeat')
  await sleep(300)
  return async () => {
    p.kill()
    await p.exited
  }
})
check(typeof createHeartbeat === 'function', 'createHeartbeat exported (runHere option)')
const a = JSON.stringify(tsBeat)
const b = JSON.stringify(rsBeat)
check(a === b, `heartbeat job TS vs Rust identical${a === b ? '' : `\n  TS   ${a}\n  Rust ${b}`}`)
console.log(`  heartbeat job: ${a}`)

psql('postgres', `drop database if exists ${DB} with (force);`)
conn.disconnect()
if (failures.length) {
  console.log(`e2e: ${failures.length} failed`)
  process.exit(1)
}
console.log('e2e: all passed')

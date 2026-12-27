/**
 * Per-store fairness parity: the same jobs of two stores (and platform jobs without a store) are
 * worked once by a TS bullmq `Worker` wrapped in `fairProcessor` (packages/queue/src/fair.ts) and
 * once by the Rust worker (`worker-rs test-queue` with FAIR_PER_STORE), both concurrency 3 and one
 * job per store at a time. Then one TS and one Rust worker share a queue, to show the cap holds
 * across both (the same `fair:<queue>:<storeId>` leases).
 *
 *   bun --no-env-file apps/worker-rs/tools/fair-harness.ts <path to worker-rs.exe>
 *
 * Local Dragonfly only (REDIS_URL, default redis://127.0.0.1:6379); its own `{rstest}-fair-*`
 * queues, deleted at the end.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fairProcessor } from '../../../packages/queue/src/fair.ts'

const require = createRequire(join(import.meta.dir, '../../../packages/queue/package.json'))
const { Queue, Worker } = require('bullmq') as typeof import('bullmq')
const IORedis = require('ioredis') as typeof import('ioredis').default

const exe = process.argv[2]
if (!exe) throw new Error('usage: fair-harness.ts <worker-rs exe>')
const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const RETRY_MS = 200
const KEEP = {
  removeOnComplete: { count: 100, age: 24 * 60 * 60 },
  removeOnFail: { count: 1000, age: 14 * 24 * 60 * 60 },
}

type Data = { storeId?: string; sleepMs?: number; timed?: boolean }
type Run = { by: string; name: string; attempt: number; startedAt: number; endedAt: number }

/** The same as the Rust harness processor with `timed` (src/main.rs `test_processor`). */
const timedProcessor = (by: string) => async (job: import('bullmq').Job<Data>) => {
  const startedAt = Date.now()
  if (job.data.sleepMs) await sleep(job.data.sleepMs)
  return { by, name: job.name, attempt: job.attemptsMade + 1, startedAt, endedAt: Date.now() }
}

/** Most runs of one group that were running at the same moment. */
function maxOverlap(runs: Run[]): number {
  const edges = runs.flatMap((r) => [[r.startedAt, 1] as const, [r.endedAt, -1] as const])
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let now = 0
  let max = 0
  for (const [, d] of edges) {
    now += d
    max = Math.max(max, now)
  }
  return max
}

async function finished(q: import('bullmq').Queue, total: number) {
  for (let i = 0; i < 200; i++) {
    const c = await q.getJobCounts('completed', 'failed')
    if ((c.completed ?? 0) + (c.failed ?? 0) >= total) return
    await sleep(100)
  }
}

async function results(conn: InstanceType<typeof IORedis>, q: import('bullmq').Queue, queueName: string) {
  const jobs = await q.getJobs(['completed', 'failed'])
  const runs: Record<string, Run[]> = { A: [], B: [], platform: [] }
  const attemptsMade: Record<string, string> = {}
  let deferred = 0
  for (const j of jobs) {
    const h = await conn.hgetall(`bull:${queueName}:${j.id}`)
    attemptsMade[j.name] = h.atm ?? '-'
    if (Number(h.ats ?? 0) > 1) deferred += 1
    if (h.returnvalue) runs[(j.data as Data).storeId ?? 'platform']?.push(JSON.parse(h.returnvalue))
  }
  const leftKeys = (await conn.keys(`fair:${queueName}:*`)).length
  return { jobs, runs, attemptsMade, deferred, leftKeys }
}

async function scenario(queueName: string, start: () => Promise<() => Promise<void>>) {
  const conn = new IORedis(url, { maxRetriesPerRequest: null })
  const q = new Queue(queueName, { connection: conn })
  await q.obliterate({ force: true }).catch(() => undefined)
  for (const k of await conn.keys(`fair:${queueName}:*`)) await conn.del(k)
  for (let i = 1; i <= 6; i++) await q.add(`a${i}`, { storeId: 'A', sleepMs: 400, timed: true })
  for (let i = 1; i <= 2; i++) await q.add(`b${i}`, { storeId: 'B', sleepMs: 400, timed: true })
  for (let i = 1; i <= 2; i++) await q.add(`p${i}`, { sleepMs: 400, timed: true })
  const stop = await start()
  await finished(q, 10)
  await stop()
  const r = await results(conn, q, queueName)
  const aEnds = r.runs.A.map((x) => x.endedAt).sort((x, y) => x - y)
  const out = {
    counts: await q.getJobCounts('completed', 'failed', 'wait', 'active', 'delayed'),
    // Completed with one attempt each: a job put back for a full store keeps its attempts.
    attemptsMade: Object.fromEntries(Object.entries(r.attemptsMade).sort()),
    attempt: Object.fromEntries(Object.values(r.runs).flat().map((x) => [x.name, x.attempt]).sort()),
    storeAAtOnce: maxOverlap(r.runs.A),
    storeBAtOnce: maxOverlap(r.runs.B),
    // The busy store took turns: store B was done before store A's fourth job ended.
    storeBNotStuckBehindA: Math.max(...r.runs.B.map((x) => x.endedAt)) < (aEnds[3] ?? 0),
    someJobsPutBack: r.deferred > 0,
    fairKeysLeft: r.leftKeys,
  }
  await q.obliterate({ force: true }).catch(() => undefined)
  await q.close()
  conn.disconnect()
  return { out, platformAtOnce: maxOverlap(r.runs.platform) }
}

const tsWorker = (queueName: string, concurrency: number, by: string) => {
  const conn = new IORedis(url, { maxRetriesPerRequest: null })
  const w = new Worker(queueName, fairProcessor(conn, queueName, { perStore: 1, retryDelayMs: RETRY_MS }, timedProcessor(by)), {
    connection: conn,
    concurrency,
    ...KEEP,
  })
  return async () => {
    await w.close()
    conn.disconnect()
  }
}
const rsWorker = async (queueName: string, concurrency: number) => {
  const proc = Bun.spawn([exe, 'test-queue', queueName], {
    env: { ...process.env, REDIS_URL: url, CONCURRENCY: String(concurrency), FAIR_PER_STORE: '1', FAIR_RETRY_MS: String(RETRY_MS) },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  await sleep(300)
  return async () => {
    proc.kill()
    await proc.exited
  }
}

const ts = await scenario('{rstest}-fair-ts', async () => tsWorker('{rstest}-fair-ts', 3, 'rust'))
const rs = await scenario('{rstest}-fair-rs', async () => rsWorker('{rstest}-fair-rs', 3))

// One TS and one Rust worker on one queue: store A never runs two jobs at once across both.
const mixName = '{rstest}-fair-mix'
const mixConn = new IORedis(url, { maxRetriesPerRequest: null })
const mixQ = new Queue(mixName, { connection: mixConn })
await mixQ.obliterate({ force: true }).catch(() => undefined)
for (const k of await mixConn.keys(`fair:${mixName}:*`)) await mixConn.del(k)
const stopRs = await rsWorker(mixName, 2)
const stopTs = tsWorker(mixName, 2, 'ts')
for (let i = 1; i <= 8; i++) await mixQ.add(`a${i}`, { storeId: 'A', sleepMs: 300, timed: true })
await finished(mixQ, 8)
await stopTs()
await stopRs()
const mix = await results(mixConn, mixQ, mixName)
const by = mix.runs.A.reduce<Record<string, number>>((m, x) => ({ ...m, [x.by]: (m[x.by] ?? 0) + 1 }), {})
const mixOk = mix.runs.A.length === 8 && maxOverlap(mix.runs.A) === 1 && mix.leftKeys === 0
console.log(`mixed TS + Rust workers: ${mixOk ? 'cap held' : 'CAP BROKEN'} (store A at once: ${maxOverlap(mix.runs.A)}, completed ${mix.runs.A.length}/8, by ${JSON.stringify(by)}, fair keys left ${mix.leftKeys})`)
await mixQ.obliterate({ force: true }).catch(() => undefined)
await mixQ.close()
mixConn.disconnect()

const a = JSON.stringify(ts.out, null, 2)
const b = JSON.stringify(rs.out, null, 2)
console.log(`platform jobs at once (not compared, timing): TS ${ts.platformAtOnce}, Rust ${rs.platformAtOnce}`)
if (a === b && mixOk) {
  console.log('fairness parity: identical')
  console.log(a)
  process.exit(0)
}
console.log(`fairness parity: ${a === b ? 'identical' : 'DIFFERENT'}\nTS ${a}\nRust ${b}`)
process.exit(1)

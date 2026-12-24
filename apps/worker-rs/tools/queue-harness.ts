/**
 * Queue lifecycle parity: the same BullMQ jobs (added by the real bullmq `Queue`) are worked once
 * by a TS bullmq `Worker` and once by the Rust worker (`worker-rs test-queue`), then the finished
 * job hashes are compared with times, tokens and ids masked.
 *
 *   bun apps/worker-rs/tools/queue-harness.ts <path to worker-rs.exe>
 *
 * Local Dragonfly only (REDIS_URL, default redis://127.0.0.1:6379). Uses its own queues
 * `{rstest}-ts` / `{rstest}-rs` and deletes them at the end.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(join(import.meta.dir, '../../../packages/queue/package.json'))
const { Queue, Worker, UnrecoverableError } = require('bullmq') as typeof import('bullmq')
const IORedis = require('ioredis') as typeof import('ioredis').default

const exe = process.argv[2]
if (!exe) throw new Error('usage: queue-harness.ts <worker-rs exe>')
const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const KEEP = {
  removeOnComplete: { count: 100, age: 24 * 60 * 60 },
  removeOnFail: { count: 1000, age: 14 * 24 * 60 * 60 },
}

type Data = { failTimes?: number; unrecoverable?: boolean; sleepMs?: number }

/** Same behaviour as the Rust harness processor (`test_processor` in src/main.rs). */
async function tsProcessor(job: import('bullmq').Job<Data>) {
  if (job.data.sleepMs) await sleep(job.data.sleepMs)
  if (job.data.unrecoverable) throw new UnrecoverableError('unrecoverable on purpose')
  if (job.attemptsMade < (job.data.failTimes ?? 0))
    throw new Error(`fail on purpose ${job.attemptsMade + 1}`)
  return { by: 'rust', name: job.name, attempt: job.attemptsMade + 1 }
}

async function scenario(queueName: string, start: () => Promise<() => Promise<void>>) {
  const conn = new IORedis(url, { maxRetriesPerRequest: null })
  const q = new Queue(queueName, { connection: conn })
  await q.obliterate({ force: true }).catch(() => undefined)
  const t0 = Date.now()
  await q.add('plain', { a: 1 })
  await q.add('retry-fixed', { failTimes: 2 }, { attempts: 3, backoff: 300 })
  await q.add('retry-exp-fails', { failTimes: 9 }, { attempts: 3, backoff: { type: 'exponential', delay: 200 } })
  await q.add('retry-now', { failTimes: 1 }, { attempts: 2 })
  await q.add('unrecoverable', { unrecoverable: true }, { attempts: 5, backoff: 100 })
  await q.add('delayed', {}, { delay: 1500 })
  await q.add('own-keep', {}, { removeOnComplete: true })
  await q.add('custom-id', { b: 2 }, { jobId: 'my-id-1' })
  await q.upsertJobScheduler('every-700', { every: 700 }, { name: 'tick', data: { s: 1 } })
  await q.upsertJobScheduler('cron-2s', { pattern: '*/2 * * * * *', tz: 'Asia/Kolkata' }, { name: 'cron' })
  const stop = await start()
  await sleep(5200)
  await q.removeJobScheduler('every-700')
  await q.removeJobScheduler('cron-2s')
  await sleep(800)
  await stop()
  const out: Record<string, unknown> = {}
  const delayedAt = Number(await conn.hget(`bull:${queueName}:${(await q.getJobs(['completed'])).find((j) => j.name === 'delayed')?.id}`, 'processedOn'))
  out.delayedWaited = delayedAt - t0 >= 1400
  out.counts = await q.getJobCounts('completed', 'failed', 'wait', 'active', 'delayed')
  const jobs = [...(await q.getJobs(['completed'])), ...(await q.getJobs(['failed']))]
  const byName: Record<string, unknown[]> = {}
  for (const j of jobs) {
    const h = await conn.hgetall(`bull:${queueName}:${j.id}`)
    const masked: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(h)) {
      if (['timestamp', 'processedOn', 'finishedOn', 'pb'].includes(k)) masked[k] = '<t>'
      else if (k === 'stacktrace') masked[k] = JSON.parse(v).length
      else if (k === 'opts') {
        const o = JSON.parse(v)
        for (const f of ['timestamp', 'prevMillis', 'jobId']) if (f in o) o[f] = '<t>'
        if (o.repeat) o.delay = '<t>'
        if (o.repeat) for (const f of ['startDate', 'offset']) if (f in o.repeat) o.repeat[f] = '<t>'
        masked[k] = o
      } else if (k === 'nrjid') masked[k] = '<id>'
      else masked[k] = v
    }
    const key = j.name
    byName[key] ??= []
    byName[key].push(masked)
  }
  // Schedulers run several times; keep the count and one sample.
  for (const k of ['tick', 'cron']) {
    const list = byName[k] ?? []
    out[`${k}Runs`] = list.length >= 2 ? '>=2' : list.length
    // The second iteration: the one the worker (TS or Rust) added when the first became active.
    byName[k] = list.filter((j) => (j as { opts: { repeat?: { count?: number } } }).opts.repeat?.count === 2)
  }
  const counts = out.counts as Record<string, number>
  out.counts = { ...counts, completed: counts.completed - (out.tickRuns === '>=3' ? 0 : 0) }
  // Scheduler runs depend on timing: count the one-off jobs only.
  out.counts = {
    failed: counts.failed,
    oneOffCompleted: jobs.filter((j) => !j.repeatJobKey && j.finishedOn && !j.failedReason).length,
    wait: counts.wait,
    active: counts.active,
  }
  for (const k of ['tick', 'cron']) {
  }
  out.jobs = Object.fromEntries(Object.entries(byName).sort())
  out.ownKeepRemoved = !(await q.getJobs(['completed'])).some((j) => j.name === 'own-keep')
  await q.obliterate({ force: true }).catch(() => undefined)
  await q.close()
  conn.disconnect()
  return out
}

const ts = await scenario('{rstest}-ts', async () => {
  const conn = new IORedis(url, { maxRetriesPerRequest: null })
  const w = new Worker('{rstest}-ts', tsProcessor, { connection: conn, concurrency: 3, ...KEEP })
  return async () => {
    await w.close()
    conn.disconnect()
  }
})
const rs = await scenario('{rstest}-rs', async () => {
  const proc = Bun.spawn([exe, 'test-queue', '{rstest}-rs'], {
    env: { ...process.env, REDIS_URL: url, CONCURRENCY: '3' },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  await sleep(300)
  return async () => {
    proc.kill()
    await proc.exited
  }
})

/**
 * Stalled-job recovery: a consumer takes a job and dies without finishing it (manual
 * `getNextJob`, no lock renewal, 1 s lock). The next worker's stalled check (every 1 s here)
 * must put it back and run it (maxStalledCount 1) or fail it for good (maxStalledCount 0).
 */
async function stalled(queueName: string, maxStalled: number, start: () => Promise<() => Promise<void>>) {
  const conn = new IORedis(url, { maxRetriesPerRequest: null })
  const q = new Queue(queueName, { connection: conn })
  await q.obliterate({ force: true }).catch(() => undefined)
  await q.add('stall-me', { s: 1 }, { attempts: 2, backoff: 100 })
  const crashConn = new IORedis(url, { maxRetriesPerRequest: null })
  const crasher = new Worker(queueName, null, { connection: crashConn, lockDuration: 1000, autorun: false })
  const taken = await crasher.getNextJob('crashed-token')
  // Gone without finishing the job or renewing its lock (a killed process).
  await crasher.close(true)
  crashConn.disconnect()
  const stop = await start()
  await sleep(4500)
  await stop()
  const jobs = [...(await q.getJobs(['completed'])), ...(await q.getJobs(['failed'])), ...(await q.getJobs(['wait', 'active']))]
  const out: Record<string, unknown> = { taken: taken?.name, maxStalled, counts: await q.getJobCounts('completed', 'failed', 'wait', 'active') }
  for (const j of jobs) {
    const h = await conn.hgetall(`bull:${queueName}:${j.id}`)
    const masked: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(h)) {
      if (['timestamp', 'processedOn', 'finishedOn', 'pb'].includes(k)) masked[k] = '<t>'
      else if (k === 'stacktrace') masked[k] = JSON.parse(v).length
      else masked[k] = v
    }
    out[j.name] = masked
  }
  await q.obliterate({ force: true }).catch(() => undefined)
  await q.close()
  conn.disconnect()
  return out
}

const stalledRuns: [string, unknown, unknown][] = []
for (const max of [1, 0]) {
  const tsOut = await stalled('{rstest}-stall-ts', max, async () => {
    const conn = new IORedis(url, { maxRetriesPerRequest: null })
    const w = new Worker('{rstest}-stall-ts', tsProcessor, { connection: conn, stalledInterval: 1000, maxStalledCount: max, ...KEEP })
    return async () => {
      await w.close()
      conn.disconnect()
    }
  })
  const rsOut = await stalled('{rstest}-stall-rs', max, async () => {
    const proc = Bun.spawn([exe, 'test-queue', '{rstest}-stall-rs'], {
      env: { ...process.env, REDIS_URL: url, STALLED_INTERVAL: '1000', MAX_STALLED_COUNT: String(max) },
      stdout: 'ignore',
      stderr: 'ignore',
    })
    return async () => {
      proc.kill()
      await proc.exited
    }
  })
  stalledRuns.push([`maxStalledCount ${max}`, tsOut, rsOut])
}

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)).map(([k, x]) => [k, sortKeys(x)]))
      : v
const a = JSON.stringify(sortKeys(ts), null, 2)
const b = JSON.stringify(sortKeys(rs), null, 2)
let stalledSame = true
for (const [label, x, y] of stalledRuns) {
  const sx = JSON.stringify(sortKeys(x))
  const sy = JSON.stringify(sortKeys(y))
  stalledSame &&= sx === sy
  console.log(`stalled job (${label}): ${sx === sy ? 'identical' : 'DIFFERENT'}\n  TS   ${sx}${sx === sy ? '' : `\n  Rust ${sy}`}`)
}
if (!stalledSame) process.exitCode = 1
if (a === b) {
  console.log('queue parity: identical')
  console.log(a)
} else {
  console.log('queue parity: DIFFERENT')
  const al = a.split('\n')
  const bl = b.split('\n')
  for (let i = 0; i < Math.max(al.length, bl.length); i++)
    if (al[i] !== bl[i]) console.log(`${i}: ts ${al[i]}\n${i}: rs ${bl[i]}`)
  process.exit(1)
}
process.exit(process.exitCode ?? 0)

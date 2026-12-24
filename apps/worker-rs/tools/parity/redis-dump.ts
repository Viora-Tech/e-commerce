/**
 * Prints one BullMQ queue's state under a test prefix as JSON (job hashes with times masked,
 * wait/prioritized/delayed members), then deletes those keys. Used by run.py for sweeps that add
 * jobs. Test prefixes only (`wrs...`).
 *   bun redis-dump.ts <prefix> <queue>
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
const IORedis = require('ioredis') as typeof import('ioredis').default
const [prefix, queue] = process.argv.slice(2)
if (!prefix?.startsWith('wrs') || !queue) throw new Error('usage: redis-dump.ts wrs<prefix> <queue>')
const r = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379')
const base = `${prefix}:${queue}:`
const keys = (await r.keys(`${base}*`)).sort()
const out: Record<string, unknown> = {}
for (const k of keys) {
  const short = k.slice(base.length)
  const type = await r.type(k)
  if (short === 'events' || short === 'id' || short === 'pc') continue
  if (type === 'hash') {
    const h = await r.hgetall(k)
    if (h.timestamp) h.timestamp = '<t>'
    out[short] = Object.fromEntries(Object.entries(h).sort())
    if (h.opts) (out[short] as Record<string, unknown>).opts = JSON.parse(h.opts)
  } else if (type === 'zset') out[short] = await r.zrange(k, 0, -1)
  else if (type === 'list') out[short] = await r.lrange(k, 0, -1)
  else out[short] = type
}
if (keys.length) await r.del(...keys)
console.log(JSON.stringify(out))
r.disconnect()

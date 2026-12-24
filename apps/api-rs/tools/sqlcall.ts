/**
 * Runs one procedure as the Waimers owner on the parity copy and prints every statement it
 * sends (with parameters) and, with SHOW_OUT=1, its answer. For writing Rust copies.
 *   cd packages/api && bun ../../apps/api-rs/tools/sqlcall.ts store.shell '{"freshCounts":true}'
 * The temporary session row is deleted at the end.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createMerchantAuth } from '../../../packages/auth/src/index'
import { procedureAt } from '../../../packages/api/src/mcp/action-catalogue'
import { appRouter } from '../../../packages/api/src/routers/_app'
import postgresLib from '../../../packages/db/node_modules/postgres'
import { drizzle } from '../../../packages/db/node_modules/drizzle-orm/postgres-js'
import * as authSchema from '../../../packages/db/src/auth-schema'
import * as storeSchema from '../../../packages/db/src/schema'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const { call } = await import(Bun.resolveSync('@orpc/server', API_DIR))
process.env.SETTINGS_SECRET ||= 'dev-only-settings-secret'
const URL = process.env.PARITY_DB ?? 'postgres://app:app@localhost:5432/commerce_apirs'
const OWNER = process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs'
process.env.DATABASE_URL ||= URL
process.env.DATABASE_URL_OWNER ||= OWNER
process.env.REDIS_URL ||= 'redis://127.0.0.1:6379'
const SECRET = 'api-rs-sqlcall-secret-0123456789abcdef'
const [path, arg] = [process.argv[2] as string, process.argv[3]]
const seen: { q: string; p: unknown[] }[] = []
let logging = false
const client = postgresLib(URL, {
  max: 2,
  debug: (_c: number, q: string, p: unknown[]) => {
    if (logging) seen.push({ q, p })
  },
})
const db = Object.assign(drizzle(client, { schema: { ...storeSchema, ...authSchema }, casing: 'snake_case' }), { $client: client })
const owner = postgresLib(OWNER, { max: 1 })
const [st] = await owner`select id, organization_id from store where slug = ${process.env.STORE_SLUG ?? 'waimers'}`
const [own] = await owner`select user_id from member where organization_id = ${st?.organization_id} and role = 'owner' limit 1`
const token = randomBytes(24).toString('base64url')
const id = `sqlcall_${randomBytes(8).toString('hex')}`
await owner`insert into session (id, expires_at, token, user_id, active_organization_id)
  values (${id}, now() + interval '7 days' - interval '1 hour', ${token}, ${own?.user_id}, ${st?.organization_id})`
const auth = createMerchantAuth({ db: db as never, baseURL: 'http://localhost:3200', secret: SECRET, sendOtp: async () => undefined })
const headers = new Headers({
  cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${createHmac('sha256', SECRET).update(token).digest('base64')}`)}`,
})
try {
  const proc = procedureAt(appRouter, path)
  if (!proc) throw new Error(`no procedure ${path}`)
  logging = true
  const out = await call(proc, arg ? JSON.parse(arg) : undefined, {
    context: { db, auth, headers, visitors: { live: async () => 0, daily: async (_s: string, d: string[]) => d.map(() => 0) }, notifications: { add: async () => undefined } },
    path: path.split('.'),
  } as never)
  logging = false
  for (const { q, p } of seen) if (!/^(begin|commit|rollback)/i.test(q)) console.log(`${q}\n-- ${JSON.stringify(p)}\n`)
  if (process.env.SHOW_OUT) console.log(JSON.stringify(out, null, 1))
} finally {
  await owner`delete from session where id = ${id}`
  await owner.end()
  await client.end()
}

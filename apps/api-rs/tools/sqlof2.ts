/**
 * Like sqlof.ts, with the parameters: prints every statement a TS service sends and its
 * parameters, run against the parity copy in a rolled-back store transaction.
 *   cd packages/api && bun ../../apps/api-rs/tools/sqlof2.ts dashboardSummary
 */
import postgresLib from '../../../packages/db/node_modules/postgres'
import { drizzle } from '../../../packages/db/node_modules/drizzle-orm/postgres-js'
import * as schema from '../../../packages/db/src/schema'

const URL = process.env.PARITY_DB ?? 'postgres://app:app@localhost:5432/commerce_apirs'
const name = process.argv[2]
const arg = process.argv[3]
const seen: { q: string; p: unknown[] }[] = []
const client = postgresLib(URL, { max: 1, debug: (_c: number, q: string, p: unknown[]) => seen.push({ q, p }) })
const db = drizzle(client, { schema, casing: 'snake_case' })
const { sql } = await import(Bun.resolveSync('drizzle-orm', import.meta.dir + '/../../../packages/api'))
const owner = postgresLib(process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs')
const [st] = await owner`select id from store where slug = 'waimers'`
await owner.end()
const storeId = (st as { id: string }).id
const run: Record<string, (tx: never) => Promise<unknown>> = {
  dashboardSummary: async (tx) =>
    (await import('../../../packages/api/src/services/dashboard.service')).dashboardSummary(tx, { storeId }),
  dashboardCharts: async (tx) =>
    (await import('../../../packages/api/src/services/dashboard.service')).dashboardCharts(tx, { storeId, range: 7 }),
  homeAnalytics: async (tx) =>
    (await import('../../../packages/api/src/services/home-analytics.service')).homeAnalytics(tx, {
      storeId, from: '2026-12-01', to: arg ?? '2026-12-24', compare: 'previous',
    }),
  inventoryStats: async (tx) => {
    const { inventoryStats } = await import('../../../packages/api/src/services/inventory.service')
    return inventoryStats(tx, arg ?? 'ae7abfbd-d154-4452-a9e2-223b67059660')
  },
  inventoryFacets: async (tx) =>
    (await import('../../../packages/api/src/services/inventory.service')).inventoryFacets(tx),
  listInventory: async (tx) =>
    (await import('../../../packages/api/src/services/inventory.service')).listInventory(tx, {
      locationId: 'ae7abfbd-d154-4452-a9e2-223b67059660', page: 1, perPage: 25, ...(arg ? JSON.parse(arg) : {}),
    } as never),
  analyticsLive: async (tx) =>
    (await import('../../../packages/api/src/services/analytics.service')).analyticsLive(tx, {}),
  bigSaleDays: async (tx) =>
    (await import('../../../packages/api/src/services/analytics.service')).bigSaleDays(tx),
}
const fn = run[name ?? '']
if (!fn) throw new Error(`unknown: ${name}; one of ${Object.keys(run).join(', ')}`)
let out: unknown
await db
  .transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.store_id', ${storeId}, true)`)
    seen.length = 0
    out = await fn(tx as never)
    throw new Error('rollback')
  })
  .catch((e) => { if (String(e).indexOf('rollback') < 0) console.error(e) })
for (const { q, p } of seen) if (!/^(begin|commit|rollback)/i.test(q)) console.log(`${q}\n-- ${JSON.stringify(p)}\n`)
if (process.env.SHOW_OUT) console.log(JSON.stringify(out, null, 1))
await client.end()

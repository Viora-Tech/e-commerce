/**
 * Prints the SQL statements a TS service sends (as Drizzle renders them), by running it against
 * the local parity copy in a rolled-back store transaction. For writing Rust copies.
 *   cd packages/api && bun ../../apps/api-rs/tools/sqlof.ts homeFacts
 */
import { createDb } from '../../../packages/db/src/client'

const URL = process.env.PARITY_DB ?? 'postgres://app:app@localhost:5432/commerce_apirs'
const name = process.argv[2]
const seen: string[] = []
const db = createDb(URL, { onStatement: (q) => seen.push(q) })
const { sql } = await import(Bun.resolveSync('drizzle-orm', import.meta.dir + '/../../../packages/api'))
const owner = createDb(process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs')
const [st] = await owner.execute(sql`select id from store where slug = 'waimers'`)
await owner.$client.end()
const storeId = (st as { id: string }).id
const run: Record<string, (tx: never) => Promise<unknown>> = {
  homeFacts: async (tx) => (await import('../../../packages/api/src/services/home-facts.service')).homeFacts(tx),
}
const fn = run[name ?? '']
if (!fn) throw new Error(`unknown: ${name}; one of ${Object.keys(run).join(', ')}`)
await db
  .transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.store_id', ${storeId}, true)`)
    seen.length = 0
    await fn(tx as never)
    throw new Error('rollback')
  })
  .catch(() => undefined)
for (const q of seen) if (!/^(begin|commit|rollback)/i.test(q)) console.log(`${q}\n`)
await db.$client.end()

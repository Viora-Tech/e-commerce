/**
 * Prints the SQL statements a TS read makes (drizzle's text, `$n` placeholders), so a Rust port
 * can copy them exactly. Reads only, inside a transaction that is rolled back, on a test database:
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce_test_core \
 *     bun --no-env-file apps/worker-rs/tools/sql-log.ts <what> [storeId]
 * what: report-daily | report-weekly | report-monthly (performanceReport for 7 Dec 2026, 10:30 IST)
 */
import { createDb, withStore } from '../../../packages/db/src/index.ts'

const url = process.env.DATABASE_URL ?? ''
if (!url.includes('commerce_test')) throw new Error('test databases only')
const seen: string[] = []
const db = createDb(url, { max: 1, onStatement: (q) => seen.push(q) })
const what = process.argv[2] ?? ''
const storeId = process.argv[3] ?? '00000000-0000-4000-8000-000000000000'
const now = new Date('2026-12-07T05:00:00.000Z')

const { performanceReport } = await import('../../../packages/core/src/member-account/report-figures.ts')
const { reportPeriod } = await import('../../../packages/core/src/member-account/report-periods.ts')
class Rollback extends Error {}
await withStore(db, storeId, async (tx) => {
  const ctx = { storeId, tx } as never
  const kind = what.replace('report-', '') as 'daily' | 'weekly' | 'monthly'
  seen.length = 0
  if (what.startsWith('report-')) await performanceReport(ctx, reportPeriod(kind, now), { adminUrl: 'https://admin.test' })
  for (const q of seen) console.log(`${q};\n`)
  throw new Rollback()
}).catch((e) => {
  if (!(e instanceof Rollback)) throw e
})
process.exit(0)

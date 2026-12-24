/**
 * Prints a digest of the parity copy: every public and auth table's row count, plus md5 of the
 * store rows, store_member rows, store_plan and app tables the parity fixtures touch. Run it
 * before and after a parity run and diff the two outputs: they must be identical.
 *   cd packages/api && bun ../../apps/api-rs/tools/dbcheck.ts > before.txt
 */
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const postgres = (await import(Bun.resolveSync('postgres', join(API_DIR, '../db')))).default
const sql = postgres(process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs', { max: 1 })
const tables = await sql`select schemaname, tablename from pg_tables where schemaname = 'public' order by tablename`
for (const t of tables) {
  const [r] = await sql.unsafe(`select count(*)::int as n from "${t.schemaname}"."${t.tablename}"`)
  console.log(`${t.tablename} ${r?.n}`)
}
for (const t of ['store', 'store_member', 'store_plan', 'app_installation', 'app_purchase', 'member', 'organization', 'role', 'theme', 'order', 'payment', 'order_note', 'notification', 'store_activity', 'store_domain']) {
  const [r] = await sql.unsafe(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from "${t}" x`)
  console.log(`md5 ${t} ${r?.h}`)
}
await sql.end()

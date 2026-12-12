import { sql } from 'drizzle-orm'
import type { Db } from './client'

/**
 * Who `db` logs in as, and whether that login skips row-level security. The running apps must
 * connect as the `app` role (NOBYPASSRLS): a superuser or BYPASSRLS login sees every store's rows
 * and lets a lookup by id alone cross stores (Claw Gears order numbered from Waimers' sequence,
 * 10 Dec 2026). The worker checks this at boot and logs an error when it is wrong.
 */
export async function connectionRole(db: Db): Promise<{ role: string; bypassesRls: boolean }> {
  const rows = await db.execute<{ role: string; rolsuper: boolean; rolbypassrls: boolean }>(sql`
    select current_user as role, rolsuper, rolbypassrls from pg_roles where rolname = current_user
  `)
  const r = rows[0]
  if (!r) return { role: 'unknown', bypassesRls: false }
  return { role: r.role, bypassesRls: r.rolsuper || r.rolbypassrls }
}

/** SOURCE OF TRUTH: platform console Rust hand-backs — WHAT: what api-rs and storefront-rs handed to Next/TS, added up per path and reason over a period, busiest first / WHY: the list to port before Next is switched off (rows written by apps/*-rs/src/gaps.rs) */
import type { Db } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { platformRead } from './access'
import type { RustHandbackService } from './client'
import { date, num } from './sql'

/** Rows the list shows at most; the rest are counted in `more`. */
const HANDBACK_LIMIT = 500

export type RustHandbackRow = {
  service: string
  path: string
  reason: string
  hits: number
  /** Days in the period it happened on. */
  days: number
  lastAt: Date | null
}

export type RustHandbackList = {
  rows: RustHandbackRow[]
  /** Every hand-back in the period, all rows. */
  totalHits: number
  /** Distinct path + reason pairs in the period. */
  total: number
}

type Row = {
  service: string
  path: string
  reason: string
  hits: string
  days: string
  last_at: string | Date | null
}

export async function listRustHandbacks(
  owner: Db,
  query: { days: number; service?: RustHandbackService | undefined },
): Promise<RustHandbackList> {
  const days = Math.min(90, Math.max(1, Math.floor(query.days)))
  const service = query.service ? sql`and service = ${query.service}` : sql``
  return platformRead(owner, async (tx) => {
    const where = sql`day > (now() at time zone 'Asia/Kolkata')::date - ${days}::int ${service}`
    const [sum] = await tx.execute<{ hits: string | null; total: string }>(sql`
      select sum(hits) as hits, count(*) as total from (
        select sum(hits) as hits from rust_handback where ${where} group by service, path, reason
      ) g`)
    const rows = await tx.execute<Row>(sql`
      select service, path, reason, sum(hits) as hits, count(*) as days, max(last_at) as last_at
      from rust_handback where ${where}
      group by service, path, reason
      order by sum(hits) desc, path
      limit ${HANDBACK_LIMIT}`)
    return {
      rows: rows.map((r) => ({
        service: r.service,
        path: r.path,
        reason: r.reason,
        hits: num(r.hits),
        days: num(r.days),
        lastAt: date(r.last_at),
      })),
      totalHits: num(sum?.hits),
      total: num(sum?.total),
    }
  })
}

import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createDb } from '../src/client'
import { newIdSql } from '../src/schema'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)

describe('newIdSql', () => {
  it('makes distinct version 7 ids carrying the current time, one per row', async () => {
    const res = await owner.execute(sql`
      select count(distinct id)::int as ids,
             bool_and(uuid_extract_version(id) = 7) as v7,
             bool_and(substr(id::text, 20, 1) in ('8', '9', 'a', 'b')) as variant,
             max(abs(('x' || substr(replace(id::text, '-', ''), 1, 12))::bit(48)::bigint
               - extract(epoch from clock_timestamp()) * 1000))::int as drift
        from (select ${newIdSql} as id from generate_series(1, 500)) made`)
    const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as {
      ids: number
      v7: boolean
      variant: boolean
      drift: number
    }[]
    expect(rows[0]).toMatchObject({ ids: 500, v7: true, variant: true })
    expect(rows[0]?.drift).toBeLessThan(5_000)
  })
})

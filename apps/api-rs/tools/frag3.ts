import { PgDialect } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import * as db from '@commerce/db'
const d = new PgDialect({ casing: 'snake_case' })
const s = (db as any).sellableStockForProducts(['00000000-0000-0000-0000-000000000001'])
const q = d.sqlToQuery((s as any).getSQL ? (s as any).getSQL() : sql`${s}`)
console.log(q.sql, JSON.stringify(q.params))
console.log(Object.keys(s))

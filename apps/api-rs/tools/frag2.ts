import { PgDialect } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import * as core from '@commerce/core'
import * as db from '@commerce/db'
const d = new PgDialect({ casing: 'snake_case' })
const show = (n: string, s: any) => { const q = d.sqlToQuery(sql`${s}`); console.log(`== ${n}\n${q.sql}\n${JSON.stringify(q.params)}`) }
show('notSystemTest', core.notSystemTest)
show('sellableLevel', (db as any).sellableLevel)
show('allCustomersSpentSql', core.allCustomersSpentSql())

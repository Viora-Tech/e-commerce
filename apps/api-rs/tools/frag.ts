import { PgDialect } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { order } from '@commerce/db'
import * as core from '@commerce/core'
import { viewFilter, pendingUpiTile } from '../../../packages/api/src/services/order-views'
import { onHoldSql } from '../../../packages/api/src/services/order-list-where'
const d = new PgDialect({ casing: 'snake_case' })
const show = (n: string, s: any) => { const q = d.sqlToQuery(sql`${s}`); console.log(`== ${n}\n${q.sql}\n${JSON.stringify(q.params)}`) }
show('paymentFinished', core.paymentFinished)
show('paymentNotFinished', core.paymentNotFinished)
show('countsAsOrder', core.countsAsOrder)
show('notTestOrder', core.notTestOrder)
show('newMoney', core.newMoney(order.totalPaise))
show('onHold', onHoldSql)
for (const v of ['all','unpaid','unfulfilled','pending_upi','balance_due','completed','cancelled','payment_not_finished','archived']) show('view '+v, viewFilter(v as any) ?? sql`true`)
show('pendingUpiTile', pendingUpiTile())
console.log(JSON.stringify({UNPAID: core.UNPAID_PAYMENT_STATUSES, UNF: core.UNFULFILLED_STATUSES, GADS: core.GOOGLE_ADS_SOURCES}))

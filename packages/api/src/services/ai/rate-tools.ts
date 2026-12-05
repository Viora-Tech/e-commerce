/**
 * The AI assistant's rates tool (Ask AI audit, 5 Dec: "what is my return rate" was answered
 * from five days of a new month, and cancelled orders could not be counted at all). One tool
 * gives the cancel, refund and return rates already worked out, for the last full month unless
 * the merchant names a period, with the period before for comparison. READ-ONLY, aggregates only.
 */
import { type AiToolSet, defineAiTool } from '@commerce/ai'
import { RETURNED_UNITS } from '@commerce/core'
import { order, orderLine, refund, type StoreTx } from '@commerce/db'
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { CANCELLED, PLACED_ORDER, SALES_ORDER } from '../sales-definition'
import { rateText } from './answer-words'
import { periodInput, resolvePeriod } from './periods'
import { type Fact, money, read, type ToolEnv, type ToolOutput } from './store-tools'

/** Orders placed in [from, to): all, cancelled, with money sent back; units ordered and returned. */
export async function ratesWindow(tx: StoreTx, from: Date, to: Date) {
  const inWindow = and(gte(order.placedAt, from), lt(order.placedAt, to))
  const refunded = sql`exists (select 1 from ${refund} where ${refund.orderId} = ${order.id}
    and ${refund.status} in ('processed', 'manual'))`
  const [o] = await tx
    .select({
      placed: sql<number>`count(*)::int`,
      cancelled: sql<number>`(count(*) filter (where ${CANCELLED}))::int`,
      refunded: sql<number>`(count(*) filter (where ${refunded}))::int`,
    })
    .from(order)
    .where(and(PLACED_ORDER, inWindow))
  const [r] = await tx
    .select({
      paise: sql<number>`coalesce(sum(${refund.amountPaise}), 0)::bigint`.mapWith(Number),
    })
    .from(refund)
    .innerJoin(order, eq(order.id, refund.orderId))
    .where(and(inArray(refund.status, ['processed', 'manual']), PLACED_ORDER, inWindow))
  const [u] = await tx
    .select({
      ordered: sql<number>`coalesce(sum(${orderLine.quantity}), 0)::int`,
      returned: sql<number>`coalesce(sum(${RETURNED_UNITS}), 0)::int`,
    })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .where(and(SALES_ORDER, inWindow))
  return {
    placed: o?.placed ?? 0,
    cancelled: o?.cancelled ?? 0,
    refunded: o?.refunded ?? 0,
    refundedPaise: r?.paise ?? 0,
    ordered: u?.ordered ?? 0,
    returned: u?.returned ?? 0,
  }
}

export function rateTools(env: ToolEnv): AiToolSet {
  return {
    orderRates: defineAiTool({
      description:
        'Cancel rate, refund rate and return rate, already worked out, for orders placed in a period, with the period before. Defaults to last month (the last full calendar month): use that unless the merchant names a period. Cancel and refund rates are shares of all orders placed (cancelled included); the return rate is units sent back out of units ordered on orders not cancelled. Copy the rates as given.',
      input: z.object(periodInput(30, 'last_month')),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const p = resolvePeriod(input, env.now(), env.store.timezone)
          const cur = await ratesWindow(tx, p.from, p.to)
          const prev = await ratesWindow(tx, p.prevFrom, p.prevTo)
          const facts: Fact[] = [
            { label: 'Period (orders placed)', value: p.label },
            { label: 'Compared with', value: p.prevLabel },
            {
              label: 'Cancelled',
              value: `${rateText(cur.cancelled, cur.placed)}; before: ${rateText(prev.cancelled, prev.placed)}`,
            },
            {
              label: 'Refunded (some or all money sent back)',
              value: `${rateText(cur.refunded, cur.placed)}, ${money(env, cur.refundedPaise)} sent back; before: ${rateText(prev.refunded, prev.placed)}`,
            },
            {
              label: 'Returned (units sent back, returns and RTO)',
              value: `${rateText(cur.returned, cur.ordered, 'units')}; before: ${rateText(prev.returned, prev.ordered, 'units')}`,
            },
          ]
          if (p.running) {
            facts.push({
              label: 'Note',
              value:
                'This period is still running: recent orders may still be cancelled or returned, so these rates can rise.',
            })
          }
          return { facts }
        }),
    }),
  }
}

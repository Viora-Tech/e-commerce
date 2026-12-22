import 'server-only'

import {
  exchangeState,
  lineAftercareRules,
  loadReturnPolicy,
  needsUnboxingVideo,
  orderReturnState,
  type ReturnPolicy,
  readStoreProfile,
  shopperClaimsClosed,
  storeCheckoutLook,
  warrantyState,
} from '@commerce/core'
import {
  customReasonCode,
  returnReasonLabel,
  WARRANTY_PROBLEM_LABELS,
} from '@commerce/core/return-reasons'
import { order } from '@commerce/db'
import { and, eq, ne } from 'drizzle-orm'
import { formatAccountDate } from '@/data/account'
import { storeTimeZone } from './account'
import { itemChoices, type ReturnsOrderView } from './returns-choices'

export type { ReturnsOrderView } from './returns-choices'

import { storeRead } from './store-cache'
import { inStore } from './store-context'
import { whatsAppHelp } from './whatsapp-help'

function reasonsOf(policy: ReturnPolicy) {
  const codes = [
    ...policy.reasons.filter((r) => r !== 'other'),
    ...policy.customReasons.map(customReasonCode),
    ...policy.reasons.filter((r) => r === 'other'),
  ]
  return codes.map((code) => ({ code, label: returnReasonLabel(code) }))
}

/**
 * Whether the page takes requests: "Let customers ask for returns online" (`policy.enabled`).
 * Off, the page says to contact the shop instead (owner, 22 Dec 2026).
 */
export async function returnsOpen(storeId: string): Promise<boolean> {
  const policy = await inStore(storeId, (tx) => loadReturnPolicy({ storeId, tx }))
  return policy.enabled
}

/** How to reach the shop when the page is closed: its WhatsApp and email (cached per store). */
export async function returnsContact(
  storeId: string,
): Promise<{ whatsapp: string | null; email: string | null }> {
  try {
    return await storeRead(storeId, 'returns-contact', async (tx) => {
      const look = await storeCheckoutLook({ tx, storeId })
      const { contactEmail } = await readStoreProfile({ tx, storeId })
      return { whatsapp: whatsAppHelp(look.contactPhone), email: contactEmail || null }
    })
  } catch {
    return { whatsapp: null, email: null }
  }
}

/** The page's view of `orderId`; null when it is not an order of this store. */
export async function loadReturnsView(
  storeId: string,
  orderId: string,
): Promise<ReturnsOrderView | null> {
  return inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const [o] = await tx
      .select({
        id: order.id,
        number: order.number,
        paymentMethod: order.paymentMethod,
        customerId: order.customerId,
      })
      .from(order)
      .where(and(eq(order.id, orderId), ne(order.status, 'draft')))
    if (!o) return null
    const [returns, exchange, warranty, timeZone] = await Promise.all([
      orderReturnState(ctx, o.id),
      exchangeState(ctx, o.id),
      warrantyState(ctx, o.id),
      storeTimeZone(tx, storeId),
    ])
    if (!returns) return null
    const { eligibility, policy } = returns
    // Blocked from claims or past the limit: no item offers a claim, the page says to contact us.
    const claimsClosed = (await shopperClaimsClosed(ctx, policy, o.customerId)) !== null
    const rules = await lineAftercareRules(
      ctx,
      policy,
      returns.lines.map((l) => l.id),
    )
    const onePerOrderUsed =
      policy.onePerOrder && returns.returns.some((r) => r.status !== 'cancelled')
    const items = returns.lines
      .filter((l) => !l.giftCard)
      .map((line) =>
        itemChoices({
          line,
          returns: {
            open: eligibility.open,
            why: eligibility.why,
            line: eligibility.lines.find((x) => x.lineId === line.id),
          },
          exchange: exchange?.open ? exchange.lines.find((x) => x.lineId === line.id) : undefined,
          warranty:
            warranty?.open && !claimsClosed
              ? warranty.lines.find((x) => x.id === line.id)
              : undefined,
          rule: rules.get(line.id),
          onePerOrderUsed,
        }),
      )
    return {
      number: o.number,
      itemCount: returns.lines.reduce((n, l) => n + l.quantity, 0),
      deliveredLabel: returns.deliveredAt ? formatAccountDate(returns.deliveredAt, timeZone) : null,
      items,
      reasons: reasonsOf(policy),
      problems: Object.entries(WARRANTY_PROBLEM_LABELS).map(([code, label]) => ({ code, label })),
      videoReasons: reasonsOf(policy)
        .map((r) => r.code)
        .filter((code) => needsUnboxingVideo(policy, code)),
      refundFee: {
        cod: o.paymentMethod === 'cod',
        codPaise: policy.refundFee.codPaise,
        prepaidPercent: policy.refundFee.prepaidPercent,
      },
      claimsClosed,
    }
  })
}

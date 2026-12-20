/** SOURCE OF TRUTH: checkClaimSerial — WHAT: a claim's serial against the units we sent: the one sent with this order, one of another order (named), not one of ours, or nothing recorded when it was packed / WHY: it tells staff; it never rejects a claim, so nothing is written and no status is decided here */
import { returnRequest, returnRequestLine, serialEvent, serialUnit } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { serialLines } from './pack'
import { cleanSerial, serialKey } from './rules'
import { findByKeys } from './units'
import { rowsByIds, type SerialRow, type SerialViewer } from './view'

export type ClaimSerialCheck = {
  /**
   * `match`: the unit sent with this order. `other_order`: ours, but not from this order; `unit`
   * says which order it is with, if any. `not_ours`: not on record. `none_recorded`: a unit of
   * this item was packed without a serial, so there is nothing to compare. `no_serial`: the
   * claim has none yet. `not_tracked`: the product does not track serials.
   */
  result: 'match' | 'other_order' | 'not_ours' | 'none_recorded' | 'no_serial' | 'not_tracked'
  serial: string | null
  /** The unit that serial is; null when it is not on record. */
  unit: SerialRow | null
  /** The serials sent with this order for the claimed item. */
  sent: string[]
  /** The serials received on this request so far. */
  cameBack: string[]
}

async function receivedSerials(ctx: StoreContext, returnId: string): Promise<string[]> {
  const rows = await ctx.tx
    .selectDistinct({ serial: serialUnit.serial })
    .from(serialEvent)
    .innerJoin(serialUnit, eq(serialUnit.id, serialEvent.serialUnitId))
    .where(
      and(
        eq(serialEvent.storeId, ctx.storeId),
        eq(serialEvent.returnRequestId, returnId),
        // In doubt when it arrived: the unit is named when it goes back in stock.
        inArray(serialEvent.kind, ['returned', 'restocked']),
      ),
    )
    .orderBy(serialUnit.serial)
  return rows.map((r) => r.serial)
}

/** Null: no such claim or order. `returnId` reads the claim's own serial, item and order. */
export async function checkClaimSerial(
  ctx: StoreContext,
  input: {
    returnId?: string | undefined
    orderId?: string | undefined
    orderLineId?: string | undefined
    serial?: string | undefined
  },
  viewer: SerialViewer,
): Promise<ClaimSerialCheck | null> {
  let { orderId } = input
  let lineIds = input.orderLineId ? [input.orderLineId] : null
  let typed = input.serial
  if (input.returnId) {
    const rows = await ctx.tx
      .select({
        orderId: returnRequest.orderId,
        serial: returnRequest.serialNumber,
        lineId: returnRequestLine.orderLineId,
      })
      .from(returnRequest)
      .leftJoin(returnRequestLine, eq(returnRequestLine.returnRequestId, returnRequest.id))
      .where(and(eq(returnRequest.id, input.returnId), eq(returnRequest.storeId, ctx.storeId)))
    const [first] = rows
    if (!first) return null
    orderId = first.orderId
    lineIds ??= rows.flatMap((r) => r.lineId ?? [])
    typed ??= first.serial ?? undefined
  }
  if (!orderId) return null
  const cameBack = input.returnId ? await receivedSerials(ctx, input.returnId) : []
  const items = (await serialLines(ctx, orderId)).filter(
    (i) => lineIds === null || lineIds.includes(i.lineId),
  )
  const recorded = items.flatMap((i) => i.recorded)
  const sent = recorded.map((u) => u.serial)
  const key = serialKey(typed ?? '')
  const serial = cleanSerial(typed ?? '') || null
  const answer = (result: ClaimSerialCheck['result'], unit: SerialRow | null = null) => ({
    result,
    serial,
    unit,
    sent,
    cameBack,
  })
  if (!key) return answer(items.length === 0 ? 'not_tracked' : 'no_serial')
  const found = await findByKeys(ctx, [key])
  const mine = recorded.find((u) => u.serialKey === key)
  // Two brands can share a serial: the claimed product's unit says more than another's.
  const other = found.find((u) => items.some((i) => i.variantId === u.variantId)) ?? found[0]
  const shown = mine ?? other
  const [unit = null] = shown ? await rowsByIds(ctx, [shown.id], viewer) : []
  if (mine) return answer('match', unit)
  if (other) return answer('other_order', unit)
  if (items.length === 0) return answer('not_tracked')
  const packed = items.reduce((n, i) => n + i.packedQuantity * i.perUnit, 0)
  return answer(recorded.length === 0 || recorded.length < packed ? 'none_recorded' : 'not_ours')
}

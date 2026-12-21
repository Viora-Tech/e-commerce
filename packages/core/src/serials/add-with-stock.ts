/** SOURCE OF TRUTH: addSerialsWithStock — WHAT: puts scanned units on record and, for new stock, raises the count by exactly the units that were accepted / WHY: the phone app adds a box in one step, so the serials and the count can never disagree; a refused serial is left out of both. WHERE: api routers/serials.ts */
import type { StoreContext } from '../context'
import { adjustStock, assertLocations } from '../inventory/levels'
import { InventoryError } from '../inventory/levels-error'
import { assertAddsStock, stockTarget } from '../inventory/scanned-code'
import { oncePerRequest } from '../inventory/stock-request'
import { type AddedSerials, addSerials } from './add'

export type AddSerialsWithStockInput = {
  requestId: string
  variantId: string
  locationId: string
  serials: readonly string[]
  /** True: units that are not in the count yet. False: units already counted, stock untouched. */
  newStock: boolean
}

/** `onHand` is the count at that location after it; null when stock was not touched. */
export type SerialsWithStock = AddedSerials & { onHand: number | null }

export async function addSerialsWithStock(
  ctx: StoreContext,
  { requestId, variantId, locationId, serials, newStock }: AddSerialsWithStockInput,
  author: string | null,
): Promise<SerialsWithStock & { replayed: boolean }> {
  const input = { variantId, locationId, serials, newStock }
  return oncePerRequest(ctx, { requestId, kind: 'add_serials_with_stock', input }, async () => {
    const target = await stockTarget(ctx, variantId)
    if (target.madeFromOthers) {
      throw new InventoryError(
        'MADE_FROM_OTHERS',
        `${target.name} is made from other items. Add the serials on those items.`,
        { storeId: ctx.storeId },
      )
    }
    const add = () => addSerials(ctx, { variantId, serials, locationId }, author)
    if (!newStock) return { ...(await add()), onHand: null }

    assertAddsStock(ctx, target)
    await assertLocations(ctx.tx, ctx.storeId, [locationId])
    const at = { storeId: ctx.storeId, variantId, locationId, reason: 'received' as const }
    // Reads and locks the count before the units, the order receiving takes them in.
    const before = await adjustStock(ctx.tx, { ...at, delta: 0 })
    const done = await add()
    const onHand =
      done.added.length > 0
        ? await adjustStock(ctx.tx, { ...at, delta: done.added.length })
        : before
    return { ...done, onHand }
  })
}

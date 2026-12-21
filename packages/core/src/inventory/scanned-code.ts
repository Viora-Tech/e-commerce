/** SOURCE OF TRUTH: saveScannedCode, ScannedCodeError, stockTarget, assertAddsStock
 * WHAT:  The phone app's "scan a new code": puts a code no product has yet on a variant, and can add
 *        the units in hand in the same step.
 * WHY:   Two people may do this at once, so a variant's barcode is never written over one the caller
 *        did not see, and one code never lands on two variants. Units are added, never set: a sale
 *        at the same moment still counts.
 * WHERE: api routers/inventory.ts; serials/add-with-stock.ts shares the checks.
 */
import { product, variant } from '@commerce/db'
import { and, eq, isNull, ne, or, sql } from 'drizzle-orm'
import { noteProductEvent, noteProductsChanged } from '../catalog/changes'
import { notSystemTest } from '../catalog/system-test'
import type { StoreContext } from '../context'
import { cleanSerial } from '../serials/rules'
import { adjustStock, assertLocations } from './levels'
import { InventoryError } from './levels-error'
import { bundleOf, itemLabel } from './shared-stock'
import { oncePerRequest } from './stock-request'

type ScannedCodeDetails = {
  /** `BARCODE_CHANGED`: the barcode the variant has now. */
  barcode?: string | null
  /** `BARCODE_TAKEN`: the variant that already has the code. */
  variantName?: string
}

/** The barcode could not be saved; `details` is what the screen shows beside the message. */
export class ScannedCodeError extends InventoryError {
  constructor(
    code: 'BARCODE_CHANGED' | 'BARCODE_TAKEN',
    message: string,
    readonly details: ScannedCodeDetails,
    storeId: string,
  ) {
    super(code, message, { storeId })
  }
}

/** Variants a scan can find: not archived, nor their product (as `inventory.findByCode`). */
const live = and(isNull(variant.archivedAt), ne(product.status, 'archived'), notSystemTest)

export type StockTarget = {
  productId: string
  name: string
  barcode: string | null
  trackInventory: boolean
  madeFromOthers: boolean
}

/** The variant a scan changes, locked so two changes to it queue. Throws `VARIANT_NOT_FOUND`. */
export async function stockTarget(ctx: StoreContext, variantId: string): Promise<StockTarget> {
  const [v] = await ctx.tx
    .select({
      productId: product.id,
      productTitle: product.title,
      title: variant.title,
      barcode: variant.barcode,
      trackInventory: variant.trackInventory,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(eq(variant.id, variantId), eq(variant.storeId, ctx.storeId), live))
    .for('no key update', { of: variant })
  if (!v) {
    throw new InventoryError('VARIANT_NOT_FOUND', 'This product was not found.', {
      storeId: ctx.storeId,
    })
  }
  return {
    productId: v.productId,
    name: itemLabel(v.productTitle, v.title),
    barcode: v.barcode || null,
    trackInventory: v.trackInventory,
    madeFromOthers: (await bundleOf(ctx.tx, variantId)) !== null,
  }
}

/** Throws unless units can be added to this variant's own count. */
export function assertAddsStock(ctx: StoreContext, target: StockTarget): void {
  if (target.madeFromOthers) {
    throw new InventoryError(
      'MADE_FROM_OTHERS',
      `${target.name} is made from other items. Add the stock on those items.`,
      { storeId: ctx.storeId },
    )
  }
  if (!target.trackInventory) {
    throw new InventoryError(
      'STOCK_NOT_TRACKED',
      `Stock is not counted for ${target.name}. Turn on stock tracking first.`,
      { storeId: ctx.storeId },
    )
  }
}

export type SaveScannedCodeInput = {
  requestId: string
  variantId: string
  code: string
  /** The barcode the caller saw on the variant. */
  expectedBarcode: string | null
  add?: { locationId: string; units: number } | undefined
}

/** `onHand` is the new count at that location; null when no units were added. */
export type SavedScannedCode = { barcode: string; onHand: number | null }

export async function saveScannedCode(
  ctx: StoreContext,
  { requestId, variantId, code: scanned, expectedBarcode, add }: SaveScannedCodeInput,
): Promise<SavedScannedCode & { replayed: boolean }> {
  const code = cleanSerial(scanned)
  if (!code) {
    throw new InventoryError('CODE_EMPTY', 'Scan or type a code.', { storeId: ctx.storeId })
  }
  const input = {
    variantId,
    code,
    expectedBarcode,
    add: add ? { locationId: add.locationId, units: add.units } : null,
  }
  return oncePerRequest(ctx, { requestId, kind: 'save_scanned_code', input }, async () => {
    // The same new code put on two variants at once: the second waits and is told who has it.
    await ctx.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`barcode:${ctx.storeId}:${code.toLowerCase()}`}, 0))`,
    )
    const target = await stockTarget(ctx, variantId)
    if (target.barcode !== code) {
      if (target.barcode !== (expectedBarcode || null)) {
        throw new ScannedCodeError(
          'BARCODE_CHANGED',
          target.barcode
            ? `${target.name} now has the barcode ${target.barcode}.`
            : `The barcode of ${target.name} was removed.`,
          { barcode: target.barcode },
          ctx.storeId,
        )
      }
      await assertCodeFree(ctx, variantId, code)
      await ctx.tx.update(variant).set({ barcode: code }).where(eq(variant.id, variantId))
      await noteProductsChanged(ctx.tx, [target.productId], ctx.storeId)
      await noteProductEvent(ctx.tx, ctx.storeId, 'product.updated', [target.productId])
    }
    if (!add) return { barcode: code, onHand: null }
    assertAddsStock(ctx, target)
    await assertLocations(ctx.tx, ctx.storeId, [add.locationId])
    const onHand = await adjustStock(ctx.tx, {
      storeId: ctx.storeId,
      variantId,
      locationId: add.locationId,
      delta: add.units,
      reason: 'received',
    })
    return { barcode: code, onHand }
  })
}

/** No other live variant may answer to this code, as its barcode or its SKU. */
async function assertCodeFree(ctx: StoreContext, variantId: string, code: string): Promise<void> {
  const wanted = code.toLowerCase()
  const [other] = await ctx.tx
    .select({ productTitle: product.title, title: variant.title })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(
        eq(variant.storeId, ctx.storeId),
        ne(variant.id, variantId),
        live,
        or(
          sql`lower(trim(${variant.barcode})) = ${wanted}`,
          sql`lower(trim(${variant.sku})) = ${wanted}`,
        ),
      ),
    )
    .limit(1)
  if (!other) return
  const variantName = itemLabel(other.productTitle, other.title)
  throw new ScannedCodeError(
    'BARCODE_TAKEN',
    `${variantName} already has the code ${code}.`,
    { variantName },
    ctx.storeId,
  )
}

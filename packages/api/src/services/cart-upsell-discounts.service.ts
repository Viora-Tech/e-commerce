/**
 * The Cart drawer app's own discounts (its Discounts page, Upcart's Create discount): list them
 * as live and draft, save one from the builder (Publish & exit makes it active, Save draft keeps
 * it off), switch one on or off, delete one, and apply the app's Discount combinations to all of
 * them. Rows are our discount engine's, `managed_by = 'cart-upsell-discount'`, so checkout prices
 * them like any other discount and the store's Discounts page shows them as the app's.
 */
import {
  type AppDiscountForm,
  AppDiscountFormSchema,
  appDiscountForm,
  CART_UPSELL_DISCOUNT_MANAGER,
  type CartUpsellSettings,
  DiscountInputSchema,
  toAppDiscountInput,
} from '@commerce/core'
import { discount, type StoreTx } from '@commerce/db'
import { and, desc, eq } from 'drizzle-orm'
import { assertCodeFree, deleteDiscount, toRow } from './discount.service'

const MANAGER = CART_UPSELL_DISCOUNT_MANAGER

export type AppDiscountRow = {
  id: string
  title: string
  code: string | null
  live: boolean
  /** The builder's form: the list describes the reward and triggers from it. */
  form: AppDiscountForm
  usedCount: number
  updatedAt: Date
}

const mine = (id: string) => and(eq(discount.id, id), eq(discount.managedBy, MANAGER))

/** Every app discount, newest first. */
export async function listAppDiscounts(tx: StoreTx): Promise<AppDiscountRow[]> {
  const rows = await tx
    .select()
    .from(discount)
    .where(eq(discount.managedBy, MANAGER))
    .orderBy(desc(discount.updatedAt))
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    code: r.code,
    live: r.status === 'active',
    form: appDiscountForm(r),
    usedCount: r.usedCount,
    updatedAt: r.updatedAt,
  }))
}

/** One app discount as the builder's form, or null. */
export async function getAppDiscount(
  tx: StoreTx,
  id: string,
): Promise<{ form: AppDiscountForm; live: boolean } | null> {
  const [row] = await tx.select().from(discount).where(mine(id))
  return row ? { form: appDiscountForm(row), live: row.status === 'active' } : null
}

/** Create or update an app discount from the builder; `publish` makes it active. */
export async function saveAppDiscount(
  tx: StoreTx,
  storeId: string,
  input: { id?: string | undefined; form: unknown; publish: boolean },
  settings: CartUpsellSettings,
): Promise<{ id: string }> {
  const form = AppDiscountFormSchema.parse(input.form)
  const parsed = DiscountInputSchema.parse(
    toAppDiscountInput(form, settings.combinesWith, input.publish ? 'active' : 'disabled'),
  )
  const row = { ...toRow(storeId, parsed), managedBy: MANAGER }
  await assertCodeFree(tx, row.code, input.id)
  if (input.id) {
    const [updated] = await tx
      .update(discount)
      .set(row)
      .where(mine(input.id))
      .returning({ id: discount.id })
    if (!updated) throw new Error('Discount not found')
    return updated
  }
  const [created] = await tx.insert(discount).values(row).returning({ id: discount.id })
  if (!created) throw new Error('Could not save the discount')
  return created
}

/** Switch an app discount on (live) or off (draft). */
export async function setAppDiscountLive(tx: StoreTx, id: string, live: boolean): Promise<void> {
  await tx
    .update(discount)
    .set({ status: live ? 'active' : 'disabled', updatedAt: new Date() })
    .where(mine(id))
}

/** Delete an app discount (one used on orders is switched off instead, keeping its history). */
export async function deleteAppDiscount(
  tx: StoreTx,
  id: string,
): Promise<{ outcome: 'deleted' | 'disabled' } | null> {
  const [row] = await tx.select({ id: discount.id }).from(discount).where(mine(id))
  if (!row) return null
  // The app owns it: clear the owner so the shared delete (usage check) may act.
  await tx.update(discount).set({ managedBy: null }).where(eq(discount.id, id))
  const out = await deleteDiscount(tx, id)
  if (out?.outcome === 'disabled') {
    await tx.update(discount).set({ managedBy: MANAGER }).where(eq(discount.id, id))
  }
  return out
}

/** The app's Discount combinations, written onto every app discount. */
export async function applyAppCombinations(
  tx: StoreTx,
  combinesWith: CartUpsellSettings['combinesWith'],
): Promise<void> {
  await tx
    .update(discount)
    .set({ combinesWith, updatedAt: new Date() })
    .where(eq(discount.managedBy, MANAGER))
}

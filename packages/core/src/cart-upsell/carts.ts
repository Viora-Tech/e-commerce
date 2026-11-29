/** SOURCE OF TRUTH: Cart drawer carts list — WHAT: the store's many cart drawers (Upcart's All carts: live and draft), making one (from scratch or a layout template), duplicating, renaming, deleting, switching which cart is live (Activate / Deactivate) and starting an A/B test from a draft cart / WHY: one cart is live at a time (role 'a') unless an A/B test runs (role 'b'); the money offers (bundles, quantity breaks, post-purchase) are the store's, so they move with the live cart and both test arms price the same */
import { cartDrawer } from '@commerce/db'
import { desc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { applyLayout } from './presets'
import {
  type CartDrawerConfig,
  type DrawerLayout,
  defaultCartDrawerConfig,
  parseCartDrawerConfig,
} from './schemas'
import {
  CartDrawerNotSetUp,
  drawerRowById,
  drawerRows,
  publishCartDrawer,
  unpublishCartDrawer,
} from './service'
import { createVersionB, endVersionB, setVersionBTraffic } from './versions'

export type CartListRow = {
  id: string
  name: string
  /** 'a' (main cart), 'b' (the A/B test's other cart) or null (a draft on the shelf). */
  role: 'a' | 'b' | null
  /** Shoppers can see it now. */
  live: boolean
  trafficPercent: number | null
  layout: DrawerLayout
  updatedAt: Date
  publishedAt: Date | null
}

const MAX_NAME = 60
const MAX_CARTS = 20

const configOf = (raw: unknown): CartDrawerConfig =>
  parseCartDrawerConfig(raw) ?? defaultCartDrawerConfig()

const cleanName = (name: string): string => {
  const n = name.trim().slice(0, MAX_NAME)
  if (!n) throw new CartDrawerNotSetUp('Give the cart a name')
  return n
}

/** A copy of a config with no discount ids (a new cart makes its own discounts when live). */
function withoutDiscountIds(c: CartDrawerConfig): CartDrawerConfig {
  return {
    ...c,
    rewards: { ...c.rewards, tiers: c.rewards.tiers.map((t) => ({ ...t, discountId: null })) },
    upsells: { ...c.upsells, discountId: null },
  }
}

/** Every cart, live ones first, then the newest drafts. */
export async function listDrawerCarts(ctx: StoreContext): Promise<CartListRow[]> {
  const rows = await ctx.tx.select().from(cartDrawer).orderBy(desc(cartDrawer.updatedAt))
  const rank = (r: CartListRow) => (r.role === 'a' ? 0 : r.role === 'b' ? 1 : 2)
  return rows
    .map(
      (r): CartListRow => ({
        id: r.id,
        name: r.name,
        role: r.role ?? null,
        live: r.role !== null && r.live !== null,
        trafficPercent: r.role === 'b' ? (r.trafficPercent ?? 50) : null,
        layout: configOf(r.draft).settings.layout,
        updatedAt: r.updatedAt,
        publishedAt: r.publishedAt,
      }),
    )
    .sort((x, y) => rank(x) - rank(y))
}

/** A new cart from scratch or from a layout; the store's first cart becomes its main cart. */
export async function createDrawerCart(
  ctx: StoreContext,
  input: { name: string; layout?: DrawerLayout | null | undefined },
): Promise<{ id: string }> {
  const all = await ctx.tx.select({ id: cartDrawer.id }).from(cartDrawer)
  if (all.length >= MAX_CARTS) throw new CartDrawerNotSetUp('Delete a cart to make room')
  const { a } = await drawerRows(ctx.tx)
  const base = defaultCartDrawerConfig()
  const draft = input.layout ? applyLayout(base, input.layout) : base
  const [row] = await ctx.tx
    .insert(cartDrawer)
    .values({ storeId: ctx.storeId, name: cleanName(input.name), draft, role: a ? null : 'a' })
    .returning({ id: cartDrawer.id })
  if (!row) throw new Error('Could not make the cart')
  return { id: row.id }
}

/** A draft copy of a cart, named "<name> copy". */
export async function duplicateDrawerCart(ctx: StoreContext, id: string): Promise<{ id: string }> {
  const from = await drawerRowById(ctx.tx, id)
  if (!from) throw new CartDrawerNotSetUp('This cart was deleted')
  const all = await ctx.tx.select({ id: cartDrawer.id }).from(cartDrawer)
  if (all.length >= MAX_CARTS) throw new CartDrawerNotSetUp('Delete a cart to make room')
  const [row] = await ctx.tx
    .insert(cartDrawer)
    .values({
      storeId: ctx.storeId,
      name: `${from.name} copy`.slice(0, MAX_NAME),
      draft: withoutDiscountIds(configOf(from.draft)),
    })
    .returning({ id: cartDrawer.id })
  if (!row) throw new Error('Could not copy the cart')
  return { id: row.id }
}

export async function renameDrawerCart(ctx: StoreContext, id: string, name: string): Promise<void> {
  await ctx.tx
    .update(cartDrawer)
    .set({ name: cleanName(name), updatedAt: new Date() })
    .where(eq(cartDrawer.id, id))
}

/**
 * Make `toId` the main cart, carrying the store's offers (bundles, quantity breaks and the
 * post-purchase offer, with their discounts) over from the old main cart, which goes back to
 * the drafts and off the store.
 */
async function moveMain(ctx: StoreContext, toId: string): Promise<void> {
  const { a } = await drawerRows(ctx.tx)
  const to = await drawerRowById(ctx.tx, toId)
  if (!to) throw new CartDrawerNotSetUp('This cart was deleted')
  const now = new Date()
  let draft = configOf(to.draft)
  if (a && a.id !== to.id) {
    const old = configOf(a.draft)
    draft = { ...draft, productOffers: old.productOffers, postPurchase: old.postPurchase }
    // The unique (store, role) index: the old main cart lets go first.
    await ctx.tx
      .update(cartDrawer)
      .set({ role: null, live: null, updatedAt: now })
      .where(eq(cartDrawer.id, a.id))
  }
  await ctx.tx
    .update(cartDrawer)
    .set({ role: 'a', trafficPercent: null, draft, updatedAt: now })
    .where(eq(cartDrawer.id, to.id))
}

/**
 * Put a cart live: it becomes the main cart and its draft is published (its rewards' and
 * upsell's discounts written, the old cart's switched off). Not while an A/B test runs.
 */
export async function activateDrawerCart(ctx: StoreContext, id: string): Promise<void> {
  const row = await drawerRowById(ctx.tx, id)
  if (!row) throw new CartDrawerNotSetUp('This cart was deleted')
  if (row.role === 'b') throw new CartDrawerNotSetUp('End the A/B test to make this cart live')
  if (row.role !== 'a') {
    const { b } = await drawerRows(ctx.tx)
    if (b) throw new CartDrawerNotSetUp('End the A/B test before you switch the live cart')
    await moveMain(ctx, id)
  }
  await publishCartDrawer(ctx, 'a')
}

/** Take a cart off the store: the main cart (which also ends a test) or the test's cart. */
export async function deactivateDrawerCart(ctx: StoreContext, id: string): Promise<void> {
  const row = await drawerRowById(ctx.tx, id)
  if (!row) return
  if (row.role === 'b') return endVersionB(ctx, false)
  if (row.role !== 'a') return
  await endVersionB(ctx, false)
  await unpublishCartDrawer(ctx, 'a')
}

/**
 * Delete a draft cart. A live cart must be deactivated first; deleting the main cart (off the
 * store) hands the main role and the store's offers to the newest other cart.
 */
export async function deleteDrawerCart(ctx: StoreContext, id: string): Promise<void> {
  const row = await drawerRowById(ctx.tx, id)
  if (!row) return
  if (row.role === 'b' || (row.role === 'a' && row.live)) {
    throw new CartDrawerNotSetUp('Take this cart off the store before deleting it')
  }
  if (row.role === 'a') {
    const [next] = await ctx.tx
      .select({ id: cartDrawer.id })
      .from(cartDrawer)
      .where(eq(cartDrawer.storeId, ctx.storeId))
      .orderBy(desc(cartDrawer.updatedAt))
      .limit(2)
      .then((rs) => rs.filter((r) => r.id !== id))
    if (next) await moveMain(ctx, next.id)
  }
  await ctx.tx.delete(cartDrawer).where(eq(cartDrawer.id, id))
}

/**
 * Start an A/B test from the carts list: the live cart against a draft cart (or a copy of the
 * live one), at `percent` of measured visitors, live at once over the live cart's money offers.
 */
export async function startDrawerCartTest(
  ctx: StoreContext,
  input: { cartId?: string | undefined; percent: number },
): Promise<{ id: string }> {
  const { a } = await drawerRows(ctx.tx)
  if (!a?.live) throw new CartDrawerNotSetUp('Put a cart live before you test another one')
  const out = await createVersionB(ctx, input.cartId)
  await setVersionBTraffic(ctx, input.percent)
  await publishCartDrawer(ctx, 'b')
  return out
}

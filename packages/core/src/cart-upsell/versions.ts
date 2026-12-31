/** SOURCE OF TRUTH: Cart drawer versions — WHAT: starting, sizing and ending the A/B split (Version B is a second `cart_drawer` row), the signed, expiring sandbox preview link that shows a draft on the storefront without publishing, and what the storefront mounts (`liveCartDrawers`: Version A and a live Version B with its traffic share) / WHY: one place decides which configs shoppers can get; the preview never changes what other shoppers see */
import { cartDrawer, type StoreTx } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { signOrderToken, verifyOrderToken } from '../preorder/balance-link'
import { MAX_B_TRAFFIC } from './ab'
import { cartUpsellSettings } from './app-settings'
import { cleanCustomHtml } from './clean-custom'
import { type CartDrawerConfig, defaultCartDrawerConfig, parseCartDrawerConfig } from './schemas'

/** A stored config parsed, with its Custom HTML cleaned for the storefront. */
const cleanConfig = (raw: unknown): CartDrawerConfig | null => {
  const c = parseCartDrawerConfig(raw)
  return c ? cleanCustomHtml(c) : null
}

import { CartDrawerNotSetUp, cartUpsellInstalled, drawerRowById, drawerRows } from './service'
import type { StickyCart } from './sticky-schema'

/** How long a preview link works. */
const CART_PREVIEW_TTL_MS = 24 * 60 * 60_000

const PREVIEW_PURPOSE = 'cart-drawer-preview'

/**
 * Start an A/B test at half the traffic: Version B is a draft cart from the carts list
 * (`fromCartId`), or else a copy of Version A's draft.
 */
export async function createVersionB(
  ctx: StoreContext,
  fromCartId?: string,
): Promise<{ id: string }> {
  const { a, b } = await drawerRows(ctx.tx)
  if (!a) throw new CartDrawerNotSetUp()
  if (b) return { id: b.id }
  if (fromCartId) {
    const from = await drawerRowById(ctx.tx, fromCartId)
    if (!from || from.role) throw new CartDrawerNotSetUp('Pick a draft cart to test')
    await ctx.tx
      .update(cartDrawer)
      .set({ role: 'b', trafficPercent: 50, updatedAt: new Date() })
      .where(eq(cartDrawer.id, from.id))
    return { id: from.id }
  }
  const draft = parseCartDrawerConfig(a.draft) ?? defaultCartDrawerConfig()
  const [row] = await ctx.tx
    .insert(cartDrawer)
    .values({
      storeId: ctx.storeId,
      name: `${a.name} (B)`,
      draft,
      role: 'b',
      trafficPercent: 50,
      // After A by a millisecond at least, so A stays the first row.
      createdAt: new Date(Math.max(Date.now(), a.createdAt.getTime() + 1)),
    })
    .returning({ id: cartDrawer.id })
  if (!row) throw new Error('Could not start the A/B test')
  return { id: row.id }
}

/** The share of measured visitors who see Version B (1 to 99). */
export async function setVersionBTraffic(ctx: StoreContext, percent: number): Promise<void> {
  const { b } = await drawerRows(ctx.tx)
  if (!b) throw new CartDrawerNotSetUp('Start an A/B test first')
  const p = Math.max(1, Math.min(MAX_B_TRAFFIC, Math.round(percent)))
  await ctx.tx
    .update(cartDrawer)
    .set({ trafficPercent: p, updatedAt: new Date() })
    .where(eq(cartDrawer.id, b.id))
}

/**
 * End the A/B test: Version B goes back to the draft carts (off the store). With `keep`, B's
 * look and words become Version A's draft first (the merchant publishes it as usual); its money
 * offers were A's all along.
 */
export async function endVersionB(ctx: StoreContext, keep: boolean): Promise<void> {
  const { a, b } = await drawerRows(ctx.tx)
  if (!a || !b) return
  if (keep) {
    const bDraft = parseCartDrawerConfig(b.draft)
    const aDraft = parseCartDrawerConfig(a.draft)
    if (bDraft && aDraft) {
      const merged: CartDrawerConfig = {
        ...bDraft,
        rewards: aDraft.rewards,
        upsells: {
          ...bDraft.upsells,
          discount: aDraft.upsells.discount,
          discountId: aDraft.upsells.discountId,
          autoDiscount: aDraft.upsells.autoDiscount,
          autoDiscountId: aDraft.upsells.autoDiscountId,
        },
        productOffers: aDraft.productOffers,
        postPurchase: aDraft.postPurchase,
      }
      await ctx.tx
        .update(cartDrawer)
        .set({ draft: merged, updatedAt: new Date() })
        .where(eq(cartDrawer.id, a.id))
    }
  }
  await ctx.tx
    .update(cartDrawer)
    .set({ role: null, live: null, trafficPercent: null, updatedAt: new Date() })
    .where(eq(cartDrawer.id, b.id))
}

/** A signed link token that shows one drawer's draft (a version, or a cart by id) for a day. */
export async function cartPreviewToken(
  ctx: StoreContext,
  version: 'a' | 'b',
  secret: string,
  now = new Date(),
  cartId?: string,
): Promise<{ token: string; expiresAt: Date }> {
  const rows = await drawerRows(ctx.tx)
  const row = cartId ? await drawerRowById(ctx.tx, cartId) : version === 'b' ? rows.b : rows.a
  if (!row) throw new CartDrawerNotSetUp()
  return {
    token: signOrderToken(PREVIEW_PURPOSE, row.id, secret, CART_PREVIEW_TTL_MS, now),
    expiresAt: new Date(now.getTime() + CART_PREVIEW_TTL_MS),
  }
}

/**
 * The draft a preview token shows, read inside the request's store (a token minted for another
 * store finds no row); null when the token is bad or expired.
 */
export async function cartPreviewDraft(
  tx: StoreTx,
  token: string,
  secret: string,
  now = new Date(),
): Promise<{ id: string; config: CartDrawerConfig } | null> {
  const v = verifyOrderToken(PREVIEW_PURPOSE, token, secret, now)
  if (!v.ok) return null
  const [row] = await tx.select().from(cartDrawer).where(eq(cartDrawer.id, v.orderId))
  const config = row ? cleanConfig(row.draft) : null
  return row && config ? { id: row.id, config } : null
}

export type LiveCartDrawers = {
  installed: boolean
  /** Version A, when live. */
  a: { id: string; config: CartDrawerConfig } | null
  /** Version B, when both versions are live. */
  b: { id: string; config: CartDrawerConfig; trafficPercent: number } | null
  /** The sticky cart button, when it is switched on. */
  sticky: StickyCart | null
}

/** What the storefront can mount: the live versions (one cached read per store version). */
export async function liveCartDrawers(tx: StoreTx, storeId: string): Promise<LiveCartDrawers> {
  if (!(await cartUpsellInstalled(tx, storeId))) {
    return { installed: false, a: null, b: null, sticky: null }
  }
  const [{ a, b }, settings] = await Promise.all([drawerRows(tx), cartUpsellSettings(tx, storeId)])
  const aConfig = a?.live ? cleanConfig(a.live) : null
  const bConfig = b?.live ? cleanConfig(b.live) : null
  return {
    installed: true,
    a: a && aConfig ? { id: a.id, config: aConfig } : null,
    b:
      aConfig && b && bConfig
        ? { id: b.id, config: bConfig, trafficPercent: b.trafficPercent ?? 50 }
        : null,
    sticky: settings.sticky.enabled ? settings.sticky : null,
  }
}

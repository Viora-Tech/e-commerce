/** SOURCE OF TRUTH: Cart drawer & upsells app state — WHAT: whether the store installed the app, its cart drawer row (draft and live), saving the draft, Publish (writes each reward tier's and the upsell's automatic discount, `managed_by = 'cart-upsell'`) and Unpublish (switches them off) / WHY: the API, the storefront and the editor read one row; the discounts are written only here, from the same inputs the bar measures with, so the drawer and checkout agree */
import { cartDrawer, discount, type StoreTx, store } from '@commerce/db'
import { and, asc, eq } from 'drizzle-orm'
import { parseAppsSettings } from '../apps/settings'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { normaliseCode } from '../discounts/evaluate'
import { type DiscountInput, DiscountInputSchema } from '../discounts/schemas'
import { CART_UPSELL_MANAGER, tierDiscountInput, upsellDiscountInput } from './rewards'
import {
  CART_UPSELL_APP_ID,
  type CartDrawerConfig,
  CartDrawerConfigSchema,
  defaultCartDrawerConfig,
  normaliseSections,
  parseCartDrawerConfig,
} from './schemas'

export type CartDrawerState = {
  installed: boolean
  /** Null until the setup wizard (or the editor) saved a draft. */
  id: string | null
  draft: CartDrawerConfig | null
  live: CartDrawerConfig | null
  publishedAt: Date | null
  updatedAt: Date | null
}

/** A reward tier is not finished (a gift without its product or option). */
export class CartDrawerIncomplete extends CommerceError {
  constructor(label: string) {
    super('CART_DRAWER_INCOMPLETE', `Pick the gift for the reward "${label}" before publishing`)
  }
}

export class CartDrawerNotSetUp extends CommerceError {
  constructor() {
    super('CART_DRAWER_NOT_SET_UP', 'Set up the cart drawer first')
  }
}

/** Whether the store installed the app. */
export async function cartUpsellInstalled(tx: StoreTx, storeId: string): Promise<boolean> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  return parseAppsSettings(s?.apps).installed.includes(CART_UPSELL_APP_ID)
}

async function drawerRow(tx: StoreTx) {
  const [row] = await tx.select().from(cartDrawer).orderBy(asc(cartDrawer.createdAt)).limit(1)
  return row ?? null
}

/** The app's state for the admin. */
export async function cartDrawerState(ctx: StoreContext): Promise<CartDrawerState> {
  const [installed, row] = await Promise.all([
    cartUpsellInstalled(ctx.tx, ctx.storeId),
    drawerRow(ctx.tx),
  ])
  return {
    installed,
    id: row?.id ?? null,
    draft: row ? (parseCartDrawerConfig(row.draft) ?? defaultCartDrawerConfig()) : null,
    live: row?.live ? parseCartDrawerConfig(row.live) : null,
    publishedAt: row?.publishedAt ?? null,
    updatedAt: row?.updatedAt ?? null,
  }
}

/** The published drawer when the app is installed and live; null otherwise (the storefront). */
export async function liveCartDrawer(
  tx: StoreTx,
  storeId: string,
): Promise<CartDrawerConfig | null> {
  if (!(await cartUpsellInstalled(tx, storeId))) return null
  const row = await drawerRow(tx)
  return row?.live ? parseCartDrawerConfig(row.live) : null
}

/**
 * Discount ids are the server's: a saved draft keeps the ids the stored config already had for
 * the same tier (by tier id) and the upsell, whatever the browser sent.
 */
function keepServerIds(next: CartDrawerConfig, prev: CartDrawerConfig | null): CartDrawerConfig {
  const prevIds = new Map((prev?.rewards.tiers ?? []).map((t) => [t.id, t.discountId]))
  return {
    ...next,
    sections: normaliseSections(next.sections),
    rewards: {
      ...next.rewards,
      tiers: next.rewards.tiers.map((t) => ({ ...t, discountId: prevIds.get(t.id) ?? null })),
    },
    upsells: { ...next.upsells, discountId: prev?.upsells.discountId ?? null },
  }
}

/** Save the editor's draft (creates the row on the first save, from the wizard). */
export async function saveCartDrawerDraft(
  ctx: StoreContext,
  input: unknown,
): Promise<CartDrawerConfig> {
  const parsed = CartDrawerConfigSchema.parse(input)
  const row = await drawerRow(ctx.tx)
  const prev = row ? parseCartDrawerConfig(row.draft) : null
  const draft = keepServerIds(parsed, prev)
  if (row) {
    await ctx.tx
      .update(cartDrawer)
      .set({ draft, updatedAt: new Date() })
      .where(eq(cartDrawer.id, row.id))
  } else {
    await ctx.tx.insert(cartDrawer).values({ storeId: ctx.storeId, draft })
  }
  return draft
}

/** The discount row for an input, as the Discounts form saves one, owned by the app. */
function ownedRow(storeId: string, input: DiscountInput) {
  return {
    storeId,
    title: input.title,
    type: input.type ?? 'order',
    kind: 'automatic' as const,
    code: input.code ? normaliseCode(input.code) : null,
    method: input.method,
    value: input.method === 'free_shipping' ? 0 : input.value,
    minSubtotalPaise: input.minSubtotalPaise ?? null,
    minQuantity: input.minQuantity ?? null,
    appliesTo: input.appliesTo,
    appliesToIds: input.appliesTo === 'all' ? [] : input.appliesToIds,
    productValues: null,
    bxgy: input.type === 'bxgy' ? (input.bxgy ?? null) : null,
    combos: null,
    shippingStates: [],
    maxShippingPaise: null,
    customerEligibility: 'all' as const,
    eligibleIds: [],
    combinesWith: input.combinesWith,
    usageLimit: null,
    usagePerCustomer: null,
    startsAt: null,
    endsAt: null,
    status: input.status,
    managedBy: CART_UPSELL_MANAGER,
    updatedAt: new Date(),
  }
}

/** Write one owned discount: update the row it had (when still the app's), else a new one. */
async function upsertOwned(
  ctx: StoreContext,
  owned: ReadonlySet<string>,
  id: string | null,
  input: DiscountInput,
): Promise<string> {
  const row = ownedRow(ctx.storeId, DiscountInputSchema.parse(input))
  if (id && owned.has(id)) {
    await ctx.tx.update(discount).set(row).where(eq(discount.id, id))
    return id
  }
  const [created] = await ctx.tx.insert(discount).values(row).returning({ id: discount.id })
  if (!created) throw new Error('Could not save the reward discount')
  return created.id
}

/** Switch off every owned discount except the ones kept. */
async function disableOwnedExcept(ctx: StoreContext, keep: ReadonlySet<string>): Promise<void> {
  const rows = await ctx.tx
    .select({ id: discount.id })
    .from(discount)
    .where(and(eq(discount.managedBy, CART_UPSELL_MANAGER), eq(discount.status, 'active')))
  for (const r of rows) {
    if (keep.has(r.id)) continue
    await ctx.tx
      .update(discount)
      .set({ status: 'disabled', updatedAt: new Date() })
      .where(eq(discount.id, r.id))
  }
}

/**
 * Publish: write each tier's and the upsell's discount from the draft, switch off owned
 * discounts nothing uses any more (kept, not deleted: orders point at them), and make the draft
 * (with its discount ids) the live drawer.
 */
export async function publishCartDrawer(ctx: StoreContext): Promise<CartDrawerConfig> {
  const row = await drawerRow(ctx.tx)
  if (!row) throw new CartDrawerNotSetUp()
  const draft = parseCartDrawerConfig(row.draft) ?? defaultCartDrawerConfig()
  const owned = new Set(
    (
      await ctx.tx
        .select({ id: discount.id })
        .from(discount)
        .where(eq(discount.managedBy, CART_UPSELL_MANAGER))
    ).map((r) => r.id),
  )
  const rewardsOn = draft.sections.some((s) => s.key === 'rewards' && s.enabled)
  const tiers = []
  for (const t of draft.rewards.tiers) {
    if (t.reward.kind === 'gift' && (!t.reward.productId || !t.reward.variantId)) {
      throw new CartDrawerIncomplete(t.label)
    }
    const input = tierDiscountInput(t, draft.rewards.goal)
    const id = await upsertOwned(ctx, owned, t.discountId, {
      ...input,
      status: rewardsOn ? 'active' : 'disabled',
    })
    tiers.push({ ...t, discountId: id })
  }
  const upsellInput = upsellDiscountInput(draft.upsells)
  const upsellsOn = draft.sections.some((s) => s.key === 'upsells' && s.enabled)
  const upsellId =
    upsellInput && upsellsOn
      ? await upsertOwned(ctx, owned, draft.upsells.discountId, upsellInput)
      : draft.upsells.discountId
  const keep = new Set([
    ...(rewardsOn ? tiers.map((t) => t.discountId) : []),
    ...(upsellInput && upsellsOn && upsellId ? [upsellId] : []),
  ])
  await disableOwnedExcept(ctx, keep)
  const live: CartDrawerConfig = {
    ...draft,
    rewards: { ...draft.rewards, tiers },
    upsells: { ...draft.upsells, discountId: upsellId },
  }
  const now = new Date()
  await ctx.tx
    .update(cartDrawer)
    .set({ draft: live, live, publishedAt: now, updatedAt: now })
    .where(eq(cartDrawer.id, row.id))
  return live
}

/** Unpublish: shoppers get the theme's cart again and the owned discounts stop. */
export async function unpublishCartDrawer(ctx: StoreContext): Promise<void> {
  const row = await drawerRow(ctx.tx)
  if (!row) return
  await disableOwnedExcept(ctx, new Set())
  await ctx.tx
    .update(cartDrawer)
    .set({ live: null, updatedAt: new Date() })
    .where(eq(cartDrawer.id, row.id))
}

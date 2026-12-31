/** SOURCE OF TRUTH: Cart drawer & upsells app state — WHAT: whether the store installed the app, its cart drawer rows (Version A, and Version B of an A/B split: draft and live each), saving a draft, Publish (writes every reward tier's, the upsell's, each bundle's and each quantity break's automatic discount, `managed_by = 'cart-upsell'`) and Unpublish (switches them off) / WHY: the API, the storefront and the editor read these rows; the discounts are written only here, from the same inputs the bar and the product page price with, so the drawer, the product page and checkout agree */

import { cartDrawer, discount, type StoreTx, store } from '@commerce/db'
import { and, eq, isNotNull } from 'drizzle-orm'
import { parseAppsSettings } from '../apps/settings'
import type { StoreContext } from '../context'
import { normaliseCode } from '../discounts/evaluate'
import { type DiscountInput, DiscountInputSchema } from '../discounts/schemas'
import { CommerceError } from '../errors'
import { type DrawerArm, versionBLive } from './ab'
import { autoUpsellDiscountInput } from './auto-upsell-offer'
import { autoUpsellTargetIds } from './auto-upsell-targets'
import { cleanCustomHtml } from './clean-custom'
import { breakDiscountInputs, bundleDiscountInput } from './offers'
import {
  CART_UPSELL_MANAGER,
  tierDiscountInput,
  tierGoalBelow,
  upsellDiscountInput,
} from './rewards'
import {
  CART_UPSELL_APP_ID,
  type CartDrawerConfig,
  CartDrawerConfigSchema,
  defaultCartDrawerConfig,
  normaliseSections,
  parseCartDrawerConfig,
} from './schemas'

export type CartDrawerVersion = DrawerArm

export type CartDrawerState = {
  installed: boolean
  version: CartDrawerVersion
  /** Null until the setup wizard (or the editor) saved a draft. */
  id: string | null
  /** The cart's name on the carts list. */
  name: string | null
  /** 'a' (main cart), 'b' (the A/B test's other cart) or null (a draft on the shelf). */
  role: 'a' | 'b' | null
  draft: CartDrawerConfig | null
  live: CartDrawerConfig | null
  publishedAt: Date | null
  updatedAt: Date | null
  /** The A/B split: Version B's row, when there is one. */
  versionB: { id: string; live: boolean; trafficPercent: number } | null
}

/** A reward tier or an offer is not finished (a gift or add-on without its product). */
export class CartDrawerIncomplete extends CommerceError {
  constructor(label: string) {
    super('CART_DRAWER_INCOMPLETE', `Pick the product for "${label}" before publishing`)
  }
}

export class CartDrawerNotSetUp extends CommerceError {
  constructor(message = 'Set up the cart drawer first') {
    super('CART_DRAWER_NOT_SET_UP', message)
  }
}

type DrawerRow = typeof cartDrawer.$inferSelect

/** Whether the store installed the app. */
export async function cartUpsellInstalled(tx: StoreTx, storeId: string): Promise<boolean> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  return parseAppsSettings(s?.apps).installed.includes(CART_UPSELL_APP_ID)
}

/** The main cart (role 'a', Version A) and the A/B test's other cart (role 'b', Version B). */
export async function drawerRows(
  tx: StoreTx,
): Promise<{ a: DrawerRow | null; b: DrawerRow | null }> {
  const rows = await tx.select().from(cartDrawer).where(isNotNull(cartDrawer.role))
  return {
    a: rows.find((r) => r.role === 'a') ?? null,
    b: rows.find((r) => r.role === 'b') ?? null,
  }
}

/** One cart by id (inside the request's store), or null. */
export async function drawerRowById(tx: StoreTx, id: string): Promise<DrawerRow | null> {
  const [row] = await tx.select().from(cartDrawer).where(eq(cartDrawer.id, id))
  return row ?? null
}

/** The row a call means: a cart by id when given, else Version A or B. */
async function targetRow(
  tx: StoreTx,
  version: CartDrawerVersion,
  cartId?: string | undefined,
): Promise<{ row: DrawerRow | null; b: DrawerRow | null }> {
  const rows = await drawerRows(tx)
  if (cartId) return { row: await drawerRowById(tx, cartId), b: rows.b }
  return { row: version === 'b' ? rows.b : rows.a, b: rows.b }
}

const configOf = (raw: unknown): CartDrawerConfig =>
  parseCartDrawerConfig(raw) ?? defaultCartDrawerConfig()

/** The app's state for the admin, for one version or one cart (`cartId`). */
export async function cartDrawerState(
  ctx: StoreContext,
  version: CartDrawerVersion = 'a',
  cartId?: string,
): Promise<CartDrawerState> {
  const [installed, { row, b }] = await Promise.all([
    cartUpsellInstalled(ctx.tx, ctx.storeId),
    targetRow(ctx.tx, version, cartId),
  ])
  if (cartId && !row) throw new CartDrawerNotSetUp('This cart was deleted')
  const rows = { b }
  return {
    installed,
    version: row?.role === 'b' ? 'b' : version,
    id: row?.id ?? null,
    name: row?.name ?? null,
    role: row?.role ?? null,
    draft: row ? configOf(row.draft) : null,
    live: row?.live ? parseCartDrawerConfig(row.live) : null,
    publishedAt: row?.publishedAt ?? null,
    updatedAt: row?.updatedAt ?? null,
    versionB: rows.b
      ? { id: rows.b.id, live: rows.b.live !== null, trafficPercent: rows.b.trafficPercent ?? 50 }
      : null,
  }
}

/**
 * Discount ids are the server's: a saved draft keeps the ids the stored config already had for
 * the same tier, upsell, bundle and quantity break tier (by id), whatever the browser sent.
 */
function keepServerIds(next: CartDrawerConfig, prev: CartDrawerConfig | null): CartDrawerConfig {
  const tierIds = new Map((prev?.rewards.tiers ?? []).map((t) => [t.id, t.discountId]))
  const bundleIds = new Map((prev?.productOffers.bundles ?? []).map((b) => [b.id, b.discountId]))
  const breakIds = new Map(
    (prev?.productOffers.breaks ?? []).flatMap((o) =>
      o.tiers.map((t) => [`${o.id}:${t.quantity}`, t.discountId] as const),
    ),
  )
  return {
    ...next,
    sections: normaliseSections(next.sections),
    rewards: {
      ...next.rewards,
      tiers: next.rewards.tiers.map((t) => ({ ...t, discountId: tierIds.get(t.id) ?? null })),
    },
    upsells: {
      ...next.upsells,
      discountId: prev?.upsells.discountId ?? null,
      autoDiscountId: prev?.upsells.autoDiscountId ?? null,
    },
    productOffers: {
      ...next.productOffers,
      bundles: next.productOffers.bundles.map((b) => ({
        ...b,
        discountId: bundleIds.get(b.id) ?? null,
      })),
      breaks: next.productOffers.breaks.map((o) => ({
        ...o,
        tiers: o.tiers.map((t) => ({
          ...t,
          discountId: breakIds.get(`${o.id}:${t.quantity}`) ?? null,
        })),
      })),
    },
  }
}

/**
 * Save a version's (or one cart's) draft. Version A's row is made on the first save (the wizard)
 * when the store has no main cart; Version B's only by `createVersionB`.
 */
export async function saveCartDrawerDraft(
  ctx: StoreContext,
  input: unknown,
  version: CartDrawerVersion = 'a',
  cartId?: string,
): Promise<CartDrawerConfig> {
  const parsed = CartDrawerConfigSchema.parse(input)
  const { row } = await targetRow(ctx.tx, version, cartId)
  if (cartId && !row) throw new CartDrawerNotSetUp('This cart was deleted')
  if (version === 'b' && !row) throw new CartDrawerNotSetUp('Start an A/B test first')
  const draft = cleanCustomHtml(
    keepServerIds(parsed, row ? parseCartDrawerConfig(row.draft) : null),
  )
  if (row) {
    await ctx.tx
      .update(cartDrawer)
      .set({ draft, updatedAt: new Date() })
      .where(eq(cartDrawer.id, row.id))
  } else {
    await ctx.tx.insert(cartDrawer).values({ storeId: ctx.storeId, draft, role: 'a' })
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
    goalBelow: input.goalBelow ?? null,
    appliesTo: input.appliesTo,
    appliesToIds: input.appliesTo === 'all' ? [] : input.appliesToIds,
    productValues: null,
    bxgy: input.type === 'bxgy' ? (input.bxgy ?? null) : null,
    combos: input.type === 'combo' ? (input.combos ?? null) : null,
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

/** Writes owned discounts: updates the row an item had (when still the app's), else a new one. */
function ownedWriter(ctx: StoreContext, owned: ReadonlySet<string>) {
  const keep = new Set<string>()
  const write = async (id: string | null, input: DiscountInput): Promise<string> => {
    const row = ownedRow(ctx.storeId, DiscountInputSchema.parse(input))
    let out = id
    if (id && owned.has(id)) {
      await ctx.tx.update(discount).set(row).where(eq(discount.id, id))
    } else {
      const [created] = await ctx.tx.insert(discount).values(row).returning({ id: discount.id })
      if (!created) throw new Error('Could not save the offer discount')
      out = created.id
    }
    if (input.status === 'active') keep.add(out as string)
    return out as string
  }
  return { write, keep }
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

/** Refuse a draft with a gift, add-on or bundle still missing its product. */
function checkComplete(draft: CartDrawerConfig): void {
  for (const t of draft.rewards.tiers) {
    if (t.reward.kind === 'gift' && (!t.reward.productId || !t.reward.variantId)) {
      throw new CartDrawerIncomplete(t.label)
    }
  }
  for (const a of draft.addons) {
    if (!a.productId || !a.variantId) throw new CartDrawerIncomplete(a.title)
  }
  for (const b of draft.productOffers.bundles) {
    if (!b.productId) throw new CartDrawerIncomplete(b.title)
  }
}

/** Write Version A's discounts from its draft; returns the draft with the discount ids. */
async function writeOwnedDiscounts(
  ctx: StoreContext,
  draft: CartDrawerConfig,
): Promise<{ live: CartDrawerConfig; keep: Set<string> }> {
  const owned = new Set(
    (
      await ctx.tx
        .select({ id: discount.id })
        .from(discount)
        .where(eq(discount.managedBy, CART_UPSELL_MANAGER))
    ).map((r) => r.id),
  )
  const { write, keep } = ownedWriter(ctx, owned)
  const on = (k: string) => draft.sections.some((s) => s.key === k && s.enabled)
  const tiers = []
  for (const t of draft.rewards.tiers) {
    const input = tierDiscountInput(t, draft.rewards.goal, tierGoalBelow(draft.rewards, t))
    const id = await write(t.discountId, {
      ...input,
      status: on('rewards') ? 'active' : 'disabled',
    })
    tiers.push({ ...t, discountId: id })
  }
  const upsellInput = upsellDiscountInput(draft.upsells)
  const upsellId =
    upsellInput && on('upsells')
      ? await write(draft.upsells.discountId, upsellInput)
      : draft.upsells.discountId
  // Automatic picks' discount: over the products automatic mode suggests from the merchant's
  // own choices, read now (a new pick is covered at the next Publish).
  const autoInput =
    draft.upsells.mode === 'auto' && draft.upsells.autoDiscount && on('upsells')
      ? autoUpsellDiscountInput(draft.upsells, await autoUpsellTargetIds(ctx.tx, draft.upsells))
      : null
  const autoUpsellId = autoInput
    ? await write(draft.upsells.autoDiscountId, autoInput)
    : draft.upsells.autoDiscountId
  const bundles = []
  for (const b of draft.productOffers.bundles) {
    const input = bundleDiscountInput(b)
    bundles.push(input ? { ...b, discountId: await write(b.discountId, input) } : b)
  }
  const breaks = []
  for (const o of draft.productOffers.breaks) {
    const inputs = new Map(breakDiscountInputs(o).map((x) => [x.index, x.input]))
    const tiersOut = []
    for (const [i, t] of o.tiers.entries()) {
      const input = inputs.get(i)
      tiersOut.push(input ? { ...t, discountId: await write(t.discountId, input) } : t)
    }
    breaks.push({ ...o, tiers: tiersOut })
  }
  const live: CartDrawerConfig = {
    ...draft,
    rewards: { ...draft.rewards, tiers },
    upsells: { ...draft.upsells, discountId: upsellId, autoDiscountId: autoUpsellId },
    productOffers: { ...draft.productOffers, bundles, breaks },
  }
  return { live, keep }
}

/**
 * Publish a version. Version A: write each tier's, the upsell's, each bundle's and each quantity
 * break's discount from the draft, switch off owned discounts nothing uses any more (kept, not
 * deleted: orders point at them), make the draft (with its discount ids) live, and refresh a live
 * Version B over the new money offers. Version B: needs A live; B's look over A's offers.
 */
export async function publishCartDrawer(
  ctx: StoreContext,
  version: CartDrawerVersion = 'a',
): Promise<CartDrawerConfig> {
  const { a, b } = await drawerRows(ctx.tx)
  if (!a) throw new CartDrawerNotSetUp()
  const now = new Date()
  if (version === 'b') {
    if (!b) throw new CartDrawerNotSetUp('Start an A/B test first')
    const aLive = a.live ? parseCartDrawerConfig(a.live) : null
    if (!aLive) throw new CartDrawerNotSetUp('Publish Version A first')
    const draft = configOf(b.draft)
    checkComplete(draft)
    const live = versionBLive(draft, aLive)
    await ctx.tx
      .update(cartDrawer)
      .set({ live, publishedAt: now, updatedAt: now })
      .where(eq(cartDrawer.id, b.id))
    return live
  }
  const draft = configOf(a.draft)
  checkComplete(draft)
  const { live, keep } = await writeOwnedDiscounts(ctx, draft)
  await disableOwnedExcept(ctx, keep)
  await ctx.tx
    .update(cartDrawer)
    .set({ draft: live, live, publishedAt: now, updatedAt: now })
    .where(eq(cartDrawer.id, a.id))
  if (b?.live) {
    await ctx.tx
      .update(cartDrawer)
      .set({ live: versionBLive(configOf(b.draft), live), updatedAt: now })
      .where(eq(cartDrawer.id, b.id))
  }
  return live
}

/**
 * Unpublish. Version A: shoppers get the theme's cart again, the owned discounts stop, and a
 * running A/B test stops with it. Version B: every shopper sees Version A.
 */
export async function unpublishCartDrawer(
  ctx: StoreContext,
  version: CartDrawerVersion = 'a',
): Promise<void> {
  const { a, b } = await drawerRows(ctx.tx)
  const now = new Date()
  if (version === 'a') {
    if (!a) return
    await disableOwnedExcept(ctx, new Set())
    await ctx.tx
      .update(cartDrawer)
      .set({ live: null, updatedAt: now })
      .where(eq(cartDrawer.id, a.id))
  }
  if (b) {
    await ctx.tx
      .update(cartDrawer)
      .set({ live: null, updatedAt: now })
      .where(eq(cartDrawer.id, b.id))
  }
}

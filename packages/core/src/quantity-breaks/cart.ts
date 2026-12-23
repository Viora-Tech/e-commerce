/** SOURCE OF TRUTH: a picked tier into a cart — WHAT: check the tier a shopper picked against the deal running now (`tierLines`) and put its lines in the cart, all of them or none (`addTierToCart`) / WHY: the browser sends ids and counts only; a deal that ended or a size that sold out since the page loaded is refused with words, never half added. The price is not decided here: the cart's discount engine prices the tier from its lines */
import { variant } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import { addToCart, getCart } from '../cart/cart'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { liveDeal, productDeals, visitorTiers } from './product-deal'

export type TierLineInput = { variantId: string; quantity: number }

/** The tier is no longer on offer as the page showed it. */
export class DealChanged extends CommerceError {
  constructor(dealId: string, storeId?: string) {
    super('DEAL_CHANGED', `Deal ${dealId} does not offer this tier now`, { storeId })
  }
}

/** Not enough of one variant for the tier. */
export class TierOutOfStock extends CommerceError {
  readonly variantTitle: string
  readonly left: number

  constructor(variantTitle: string, left: number, storeId?: string) {
    super('TIER_OUT_OF_STOCK', `Only ${left} left in ${variantTitle}`, { storeId })
    this.variantTitle = variantTitle
    this.left = left
  }
}

/** The lines to add, the same variant once; throws `DealChanged` unless the deal has that tier. */
export async function tierLines(
  ctx: StoreContext,
  req: {
    dealId: string
    productId: string
    lines: readonly TierLineInput[]
    /** The shopper's visitor id: under an A/B test, the tiers are their version's. */
    visitorId?: string | null | undefined
  },
): Promise<TierLineInput[]> {
  const refuse = () => new DealChanged(req.dealId, ctx.storeId)
  const live = liveDeal(await productDeals(ctx, req.productId))
  if (live?.id !== req.dealId) throw refuse()
  const deal = visitorTiers(live, req.visitorId ?? null).version
  if (!deal) throw refuse()
  const wanted = new Map<string, number>()
  for (const l of req.lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 1) throw refuse()
    wanted.set(l.variantId, (wanted.get(l.variantId) ?? 0) + l.quantity)
  }
  const count = [...wanted.values()].reduce((a, b) => a + b, 0)
  if (!deal.tiers.some((t) => t.quantity === count)) throw refuse()
  const own = await ctx.tx
    .select({ id: variant.id })
    .from(variant)
    .where(and(eq(variant.productId, req.productId), inArray(variant.id, [...wanted.keys()])))
  if (own.length !== wanted.size) throw refuse()
  return [...wanted].map(([variantId, quantity]) => ({ variantId, quantity }))
}

/** Every line of a tier is in stock in the cart (with what it already held); throws otherwise. */
export async function assertTierInStock(
  ctx: StoreContext,
  cartId: string,
  lines: readonly TierLineInput[],
  before: ReadonlyMap<string, number> = new Map(),
): Promise<void> {
  const now = await getCart(ctx, cartId)
  for (const l of lines) {
    const line = now?.lines.find((x) => x.variantId === l.variantId && !x.dealExtra)
    const had = before.get(l.variantId) ?? 0
    const held = line?.quantity ?? 0
    const title = line?.variantTitle ?? ''
    // The store's cart limit held the line below what was asked for.
    if (held < had + l.quantity) {
      throw new TierOutOfStock(title, Math.max(0, held - had), ctx.storeId)
    }
    if (line && !line.preorder && held > line.available) {
      throw new TierOutOfStock(title, Math.max(0, line.available - had), ctx.storeId)
    }
  }
}

/**
 * Add a picked tier to an open cart. Run it in one transaction: any refusal (sold out, the cart
 * limit, not sold in this market) throws, so the cart never keeps half a tier.
 */
export async function addTierToCart(
  ctx: StoreContext,
  cartId: string,
  lines: readonly TierLineInput[],
  options: { marketId?: string | null | undefined } = {},
): Promise<void> {
  const cart = await getCart(ctx, cartId)
  const before = new Map((cart?.lines ?? []).map((l) => [l.variantId, l.quantity]))
  for (const l of lines) await addToCart(ctx, cartId, l.variantId, l.quantity, options)
  await assertTierInStock(ctx, cartId, lines, before)
}

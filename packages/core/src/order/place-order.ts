import { cart, type Db, order, store, withStore } from '@commerce/db'
import { eq, sql } from 'drizzle-orm'
import { isAbroad } from '../checkout/address-abroad'
import {
  cartLimitBreach,
  checkCheckoutRules,
  checkoutRuleSubtotalPaise,
  parseCheckoutSettings,
} from '../checkout/settings'
import { requestCodConfirmation } from '../cod-rto/confirm'
import { assessCheckoutRisk } from '../cod-rto/risk'
import type { StoreContext } from '../context'
import { applyDiscount } from '../discounts/evaluate'
import { resolveCartDiscount } from '../discounts/resolve'
import {
  CartLimitExceeded,
  DiscountCodeRefused,
  NotLaunchedYet,
  PaymentMethodHidden,
  ShippingRateUnavailable,
  ShippingUnavailable,
} from '../errors'
import { GIFT_CARD_PROVIDER } from '../gift-cards/service'
import { orderAdClick } from '../marketing/order-ad-click'
import { hasPaymentTriesLeft, TooManyPaymentTries } from '../payments/attempt-cap'
import {
  createPaymentAttempt,
  startPaymentAttempt,
  startPaymentWithFallback,
} from '../payments/attempts'
import { hiddenPaymentMethods } from '../payments/method-rules'
import { GATEWAY_START_TIMEOUT_MS } from '../payments/routing'
import { parsePaymentSettings } from '../payments/settings'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import { isLaunched } from '../preorder/launch'
import { priceOrderDelivery } from '../shipping/delivery-options/order'
import { lineShips } from '../shipping/profiles'
import { quoteProfileLines } from '../shipping/profiles-service'
import { runWorkflow, type WorkflowLog, type WorkflowStep } from '../workflow/run'
import { lockCartOrReplay } from './cart-replay'
import { clearOrderForAnotherMethod, orderAwaitingAnotherMethod } from './checkout-reopen'
import { enforceCheckoutRepeats } from './duplicate-checkout'
import { splitByDeliveryRoutes } from './parcel-rule-split'
import { createOrder } from './place-order-create'
import { planCheckoutDraft, prepareDraft } from './place-order-draft'
import { buyerStateOf, loadCart, mixedCartOf } from './place-order-load'
import { enforceMarket } from './place-order-market'
import {
  chargeNowPaise,
  checkCheckoutPincode,
  paidByCards,
  splitTenderPaise,
  sumPaise,
} from './place-order-rules'
import { redeemCards, spendStoreCredit } from './place-order-tenders'
import type { DraftPlan, PlaceOrderInput, PlaceOrderResult, State } from './place-order-types'
import { recomputeOrderStatuses } from './recompute'
import { releaseReserved, routeAndReserve } from './routing-service'
import { checkShownTotal } from './shown-total'

export { checkCheckoutPincode, checkGiftCardRules } from './place-order-rules'
// Re-exported from their sibling modules so callers keep this import path (#973).
export type { CheckoutDetails, PlaceOrderInput, PlaceOrderResult } from './place-order-types'

/** Nothing before `launchAt` can be added to a cart or ordered; server-enforced regardless of the client. */
const enforceLaunch: WorkflowStep<State> = {
  name: 'enforceLaunch',
  async run({ ctx, lines }) {
    const now = new Date()
    for (const line of lines) {
      if (!isLaunched(line.launchAt, now))
        throw new NotLaunchedYet(line.variantId, line.launchAt as Date, ctx.storeId)
    }
    return {}
  },
}

/**
 * Decide the discount inside the transaction, from the rules as they are now. A code the
 * shopper entered that does not work for this contact (one use per customer, customers only)
 * stops the order with `DiscountCodeRefused`: dropping it quietly charged the full price while
 * the summary still showed the discount (Razorpay asked for more than the page said).
 */
const resolveDiscount: WorkflowStep<State> = {
  name: 'resolveDiscount',
  async run({ ctx, input, cartDiscountCode, lines }) {
    if (lines.some((l) => l.giftCard)) return { discount: null }
    const code = input.discountCode === undefined ? cartDiscountCode : input.discountCode
    const { outcome, codeRejected } = await resolveCartDiscount(ctx, input.cartId, code, {
      email: input.checkout?.email,
      phone: input.checkout?.phone,
      stateCode: buyerStateOf(input.checkout),
    })
    if (code && codeRejected) throw new DiscountCodeRefused(code, codeRejected, ctx.storeId)
    return { discount: outcome }
  },
}

/**
 * Price shipping from the store's zones and rates, never from the client.
 * Bands and thresholds read the subtotal after the discount, the same number
 * the checkout preview used. A store with no zones ships free, as before
 * rates existed; a store with zones refuses an address none of them covers.
 */
const resolveShipping: WorkflowStep<State> = {
  name: 'resolveShipping',
  async run({ ctx, input, lines, discount: applied }) {
    const to = input.checkout?.address
    // Nothing to ship (gift cards, services, downloads): no charge, no option, no courier.
    if (!to || !lines.some(lineShips)) return { shipping: null }
    const { discountedSubtotalPaise } = applyDiscount(sumPaise(lines), 0, applied)
    // One rate per shipping profile in the cart, summed (rule in shipping/profiles.ts).
    // A courier-calculated rate is re-priced here (cached quote or live), never the client's.
    const courier = input.courierQuoter
      ? { storeId: ctx.storeId, quoter: input.courierQuoter }
      : undefined
    const { quote } = await quoteProfileLines(
      ctx.tx,
      lines,
      discountedSubtotalPaise,
      { stateCode: to.stateCode, pincode: to.pincode, countryCode: to.countryCode },
      courier,
    )
    // The Delivery options app quotes Indian couriers by PIN code; abroad prices by country zone.
    const fromApp =
      input.delivery && !isAbroad(to.countryCode)
        ? await priceOrderDelivery(ctx, input.delivery, {
            lines,
            valuePaise: discountedSubtotalPaise,
            zone: quote,
            payment: input.paymentProvider.id === 'cod' ? 'cod' : 'prepaid',
          })
        : null
    if (fromApp) return fromApp
    if (quote.kind === 'not_configured') return { shipping: null }
    if (quote.kind === 'no_rates') throw new ShippingUnavailable(to.pincode, ctx.storeId)
    const wanted = input.shippingRateId
    const picked = wanted ? quote.options.find((o) => o.rateId === wanted) : quote.options[0]
    if (!picked) throw new ShippingRateUnavailable(wanted ?? 'none', ctx.storeId)
    return { shipping: picked }
  },
}

/**
 * Settings → Checkout, enforced on the server whatever the form showed:
 * contact fields (email required or optional, a real mobile number, a valid
 * GSTIN, the note length), the minimum order, and the cash on delivery limits.
 * Runs before stock is reserved, so a refusal leaves nothing to undo.
 */
const enforceCheckoutRules: WorkflowStep<State> = {
  name: 'enforceCheckoutRules',
  async run({ ctx, input, lines, discount: applied, shipping, rewrite }) {
    const [s] = await ctx.tx
      .select({ preferences: store.preferences, payments: store.payments })
      .from(store)
      .where(eq(store.id, ctx.storeId))
    const settings = parseCheckoutSettings(s?.preferences)
    // Cart limit (#156): a cart filled before the limit was set, or past the storefront, stops here.
    const over = cartLimitBreach(settings.cartLimit, lines)
    if (over) throw new CartLimitExceeded(over.productId, over.title, over.max, ctx.storeId)
    const { discountPaise, shippingPaise } = applyDiscount(
      sumPaise(lines),
      shipping?.pricePaise ?? 0,
      applied,
    )
    const ruleSubtotalPaise = checkoutRuleSubtotalPaise(lines, discountPaise)
    // Payment rules (#150): a way to pay the store hides for this order is refused here too.
    const payments = parsePaymentSettings(s?.payments)
    const hidden = hiddenPaymentMethods(payments.methodRules, {
      orderValuePaise: ruleSubtotalPaise + shippingPaise,
      pincode: input.checkout?.address.pincode ?? '',
      productIds: lines.map((l) => l.productId),
    })
    if (hidden.has(input.paymentProvider.id)) {
      throw new PaymentMethodHidden(input.paymentProvider.id, ctx.storeId)
    }
    const contact = checkCheckoutRules(settings, {
      checkout: input.checkout ?? null,
      paymentProviderId: input.paymentProvider.id,
      giftCardsOnly: lines.every((l) => l.giftCard),
      ruleSubtotalPaise,
      shippingPaise,
      storeId: ctx.storeId,
    })
    let draft: DraftPlan | null = null
    if (input.checkout) {
      const keys = {
        email: contact?.email ?? input.checkout.email,
        phone: contact?.phone ?? input.checkout.phone,
      }
      draft = await planCheckoutDraft(ctx, input, { contact: keys, lines, payments, rewrite })
      // The same checkout written again (another way to pay) is no repeat of itself.
      if (draft?.reuse || rewrite) return { contact, draft }
      // The same items again (unpaid: resume it; placed: ask), then the hourly cap.
      await enforceCheckoutRepeats(ctx, {
        contact: keys,
        lines,
        paymentMethod: input.paymentProvider.id,
        windowHours: payments.duplicateCheckoutHours,
        unpaidPerHour: payments.unpaidCheckoutsPerHour,
        deviceId: input.checkoutDeviceId,
        orderAgain: input.orderAgain,
      })
      // No hard block on other unpaid orders (owner, 8 Nov 2026): the same items bring the
      // shopper back to their unpaid order above; anything else may be ordered.
    }
    return { contact, draft }
  },
}

/** The Meta ad click the order keeps beside its source: the cart's, else one matched by contact. */
const keepAdClick: WorkflowStep<State> = {
  name: 'keepAdClick',
  async run({ ctx, input, cartAttribution, contact }) {
    const typed = input.checkout
    return {
      cartAttribution: await orderAdClick(ctx, {
        cartId: input.cartId,
        attribution: cartAttribution,
        contact: { email: contact?.email ?? typed?.email, phone: contact?.phone ?? typed?.phone },
        declined: input.adClickDeclined === true,
        now: new Date(),
      }),
    }
  },
}

/** COD & RTO app: score the order, and refuse COD when the store hides it for high risk. */
const assessRisk: WorkflowStep<State> = {
  name: 'assessRisk',
  async run({ ctx, input, lines, discount: applied, shipping, contact }) {
    const co = input.checkout
    if (!co || lines.every((l) => l.giftCard)) return { risk: null }
    const d = applyDiscount(sumPaise(lines), shipping?.pricePaise ?? 0, applied)
    const risk = await assessCheckoutRisk(ctx, {
      pincode: co.address.pincode,
      phone: contact?.phone ?? co.phone,
      email: contact ? contact.email : co.email,
      line1: co.address.line1,
      line2: co.address.line2,
      orderValuePaise: checkoutRuleSubtotalPaise(lines, d.discountPaise) + d.shippingPaise,
      paymentMethod: input.paymentProvider.id,
    })
    return { risk }
  },
}

/**
 * Route the goods to warehouses and hold their stock there (order/routing.ts). Pre-order lines
 * may sell past stock within their limit; untracked goods hold nothing. Gift cards are left out.
 */
const reserveStock: WorkflowStep<State> = {
  name: 'reserveStock',
  async run({ ctx, input, lines, draft, delivery }) {
    const { parcels, reserved } = await routeAndReserve(ctx, {
      lines: lines.map((l, i) => ({
        key: String(i),
        variantId: l.variantId,
        quantity: l.quantity,
        giftCard: l.giftCard,
        preorder: l.preorder.enabled ? { enabled: true, limit: l.preorder.limit } : null,
      })),
      // Abroad there is no Indian state to route by (a composition GSTIN's limit is India's).
      buyerState: buyerStateOf(input.checkout),
    })
    // An unpaid checkout kept as a draft holds no stock (owner, 10 Nov 2026): routing above still
    // refuses goods that are gone, then the hold is given straight back. The stock is taken when
    // the money arrives (`convertCheckoutDraft`), which flags a refund if it sold out meanwhile.
    if (draft) {
      await releaseReserved(ctx, reserved)
      return { parcels: [], reserved: [] }
    }
    // Mixed carts set to ship together (#143): every parcel waits with the pre-order, as a
    // pre-order parcel does (`on_hold`: ships when it arrives), so nothing goes out first.
    const verdict = mixedCartOf(lines)
    const together = verdict.kind === 'ok' && verdict.holdTogether
    const held = together ? parcels.map((p) => ({ ...p, status: 'on_hold' as const })) : parcels
    return {
      // A location's goods checkout priced as several parcels (product rules) stay several.
      parcels: splitByDeliveryRoutes(held, delivery, (key) => lines[Number(key)]?.variantId),
      reserved,
    }
  },
  async compensate({ ctx, reserved }) {
    await releaseReserved(ctx, reserved)
  },
}

/**
 * Record the payment attempt, or settle the order when gift cards paid it all.
 * The gateway is not called here: this runs inside the transaction that holds
 * the stock reservations, so the call happens after commit
 * (`startPaymentAttempt`). Medusa orders its checkout steps the same way
 * (order first, payment last), and Saleor splits pre- and post-payment parts
 * of `complete_checkout` (patterns only: Medusa MIT, Saleor BSD-3).
 *
 * A deposit-mode pre-order only charges the deposit here (`chargeNowPaise`);
 * `order.balance_due_paise` carries what is left, and fulfilment refuses to
 * run while it is still owed (see `@commerce/core/order/fulfil`). Collecting
 * that balance is a later PR — this just charges the deposit and marks the
 * order paid-with-a-balance-due once the gateway captures it.
 */
const recordPaymentAttempt: WorkflowStep<State> = {
  name: 'recordPaymentAttempt',
  async run(state) {
    const { ctx, input, totalPaise, balanceDuePaise, giftCardPaise, storeCreditPaise, orderId } =
      state
    if (!orderId) throw new Error('recordPaymentAttempt before createOrder')
    const tender = { giftCardPaise, storeCreditPaise, totalPaise, balanceDuePaise }
    // COD & RTO app: ask a cash on delivery shopper to confirm, once nothing else paid it all. A
    // COD pick that store credit or gift cards covered has nothing to collect on delivery: no
    // "confirm your COD order" message, and no unanswered-confirmation auto-cancel of a paid order.
    if (state.risk?.verify && !paidByCards(tender)) await requestCodConfirmation(ctx, orderId)
    if (paidByCards(tender)) {
      await ctx.tx
        .update(order)
        .set({ paymentMethod: storeCreditPaise > 0 ? STORE_CREDIT_PROVIDER : GIFT_CARD_PROVIDER })
        .where(eq(order.id, orderId))
      // Paid entirely by gift cards and store credit: this never reaches applyPaymentStatus
      // (there is no gateway attempt), so the recompute here sees the captured
      // payments and writes order.paid.
      await recomputeOrderStatuses(ctx, orderId)
      return {}
    }
    // A reused order (checkout draft, another way to pay) keeps its declines: card testing guard.
    if (!(await hasPaymentTriesLeft(ctx, orderId))) {
      throw new TooManyPaymentTries(orderId, ctx.storeId)
    }
    const attempt = await createPaymentAttempt(ctx, {
      orderId,
      provider: input.paymentProvider.id,
      amountPaise: chargeNowPaise({ totalPaise, balanceDuePaise }) - splitTenderPaise(tender),
    })
    // A part paid by gift card shows as partially paid until the gateway captures; held store
    // credit counts once the gateway's capture captures it too.
    await recomputeOrderStatuses(ctx, orderId)
    return { attemptId: attempt.id }
  },
}

const markCartConverted: WorkflowStep<State> = {
  name: 'markCartConverted',
  async run({ ctx, input }) {
    await ctx.tx.update(cart).set({ status: 'converted' }).where(eq(cart.id, input.cartId))
    return {}
  },
}

/**
 * Place an order from an open cart. Must run inside `withStore`; the caller's
 * transaction rolls back on throw. Reserves stock, creates the order and
 * records a `created` payment attempt, and never calls the gateway: start the
 * attempt after this transaction commits (`startPaymentAttempt`), or use
 * `placeOrderAndPay`, which does both.
 */
export async function placeOrder(
  ctx: StoreContext,
  input: PlaceOrderInput,
  log?: WorkflowLog,
): Promise<PlaceOrderResult> {
  const replay = await lockCartOrReplay(ctx, input.cartId)
  // The cart's order whose gateway refused the store's keys, or left unpaid: placed again on the same row with
  // the way to pay the shopper picked now, never a second order (`order/checkout-reopen.ts`).
  const rewrite = replay ? await orderAwaitingAnotherMethod(ctx, { orderId: replay.orderId }) : null
  if (replay && !rewrite) return replay
  if (rewrite) await clearOrderForAnotherMethod(ctx, rewrite, input.cartId)
  // One spelling of the PIN code, and a state that agrees with it (place-order-rules.ts).
  if (input.checkout)
    input = { ...input, checkout: await checkCheckoutPincode(ctx.storeId, input.checkout) }
  const state = await runWorkflow<State>(
    {
      ctx,
      input,
      lines: [],
      cartDiscountCode: null,
      cartAttribution: null,
      cartVisitorId: null,
      cartTracking: null,
      cartMarketId: null,
      discount: null,
      shipping: null,
      delivery: null,
      backupRateId: null,
      contact: null,
      parcels: [],
      reserved: [],
      orderId: null,
      orderNumber: null,
      totalPaise: 0,
      pricing: null,
      giftCardPaise: 0,
      redemptions: [],
      storeCreditPaise: 0,
      attemptId: null,
      depositPaise: 0,
      balanceDuePaise: 0,
      risk: null,
      draft: null,
      rewrite,
    },
    [
      loadCart,
      enforceMarket,
      enforceLaunch,
      resolveDiscount,
      resolveShipping,
      enforceCheckoutRules,
      assessRisk,
      keepAdClick,
      prepareDraft,
      reserveStock,
      createOrder,
      redeemCards,
      spendStoreCredit,
      checkShownTotal,
      recordPaymentAttempt,
      markCartConverted,
    ],
    log,
  )
  if (!state.orderId || state.orderNumber === null) {
    throw new Error('placeOrder finished without an order')
  }
  const byCards = !state.attemptId
  const settledBy = state.storeCreditPaise > 0 ? STORE_CREDIT_PROVIDER : GIFT_CARD_PROVIDER
  return {
    orderId: state.orderId,
    orderNumber: state.orderNumber,
    draftNumber: state.draft?.draftNumber ?? null,
    // Paying another way for the same checkout is no second order: nothing to explain.
    resumedDraft: !!state.draft?.reuse && !rewrite,
    attemptId: state.attemptId,
    paymentStatus: byCards ? 'captured' : 'created',
    session: byCards
      ? { kind: 'none', provider: settledBy, providerRef: `${settledBy}_${state.orderId}` }
      : null,
    replayed: false,
    depositPaise: state.depositPaise,
    balanceDuePaise: state.balanceDuePaise,
  }
}

export type PlacedAndPaid = PlaceOrderResult & {
  /** True when this call captured the money; drives the payment_received notification. */
  becameCaptured: boolean
  /** The gateway's error when the attempt could not be started; the order stays placed. */
  paymentError: string | null
  /**
   * The gateway refused the store's API keys and no fallback opened the payment: checkout
   * offers the shopper another way to pay on this same order (`order/checkout-reopen.ts`).
   */
  keysRefused: boolean
}

/**
 * `placeOrder` in its own transaction, then the payment attempt started with
 * the gateway after commit. A gateway failure leaves the order placed with its
 * stock held and the attempt `failed`, ready for "Retry payment".
 */
export async function placeOrderAndPay(
  db: Db,
  storeId: string,
  input: PlaceOrderInput,
  log?: WorkflowLog,
): Promise<PlacedAndPaid> {
  const placed = await withStore(db, storeId, (tx) => placeOrder({ storeId, tx }, input, log))
  return payPlacedOrder(db, storeId, input, placed)
}

/**
 * The part of `placeOrderAndPay` after the order's transaction committed: start the gateway
 * attempt (with the store's fallbacks), or answer the cards' settlement. Also used for an order
 * the Rust storefront placed (`STOREFRONT_RS_PLACE`, apps/storefront lib/storefront-rs/
 * place-write.ts): Rust commits the same rows and leaves the gateway to this. Safe to call
 * twice: the attempt's claim lets one caller ask the gateway.
 */
export async function payPlacedOrder(
  db: Db,
  storeId: string,
  input: PlaceOrderInput,
  placed: PlaceOrderResult,
): Promise<PlacedAndPaid> {
  if (!placed.attemptId || placed.paymentStatus !== 'created') {
    const byCards = !placed.replayed && placed.paymentStatus === 'captured'
    return { ...placed, becameCaptured: byCards, paymentError: null, keysRefused: false }
  }
  const fallbacks = input.paymentFallbacks ?? []
  const started = fallbacks.length
    ? await startPaymentWithFallback(
        db,
        storeId,
        placed.attemptId,
        input.paymentProvider,
        fallbacks,
        { timeoutMs: GATEWAY_START_TIMEOUT_MS, shopperIp: input.shopperIp },
      )
    : await startPaymentAttempt(db, storeId, placed.attemptId, input.paymentProvider, console, {
        shopperIp: input.shopperIp,
      })
  return {
    ...placed,
    paymentStatus: started.status,
    session: started.session ?? placed.session,
    becameCaptured: started.becameCaptured,
    paymentError: started.error,
    keysRefused: started.keysRefused === true && started.session == null,
  }
}

/**
 * The order a cart already placed, read under the cart's lock (`lockCartOrReplay`): what
 * checkout uses when it cannot know whether the Rust storefront committed an order (a timeout
 * after the request was sent). The lock waits for a transaction still holding the cart, at most
 * `lockTimeoutMs`. Null: the cart has no order (nothing was committed for it). Throws when the
 * lock could not be had in time.
 */
export async function findPlacedForCart(
  db: Db,
  storeId: string,
  cartId: string,
  lockTimeoutMs = 10_000,
): Promise<PlaceOrderResult | null> {
  return withStore(db, storeId, async (tx) => {
    await tx.execute(
      sql.raw(`set local lock_timeout = '${Math.max(1, Math.floor(lockTimeoutMs))}ms'`),
    )
    return lockCartOrReplay({ storeId, tx }, cartId)
  })
}

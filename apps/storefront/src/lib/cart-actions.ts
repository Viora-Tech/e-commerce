'use server'

import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  addToCart,
  captureCartContact,
  dropCartAdClick,
  findRedeemableGiftCard,
  getCart,
  OutOfStock,
  type PlacedAndPaid,
  type placeOrderAndPay,
  rememberCheckoutAddress,
  setCartAttribution,
  setCartVisitor,
  setLineQuantity,
} from '@commerce/core'
import { checkoutCountry, isAbroad } from '@commerce/core/checkout-address'
import {
  collectorStore,
  FBC_COOKIE,
  FBP_COOKIE,
  syncCartMarketingConsent,
} from '@commerce/core/pixels/server'
import { type ParcelDeliveryEstimate, storeMarkets } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { checkoutContent } from '@/data/checkout'
import { readAttribution } from './attribution-cookie'
import { clearBuyNowCartId, clearsOwnCart, readBuyNowCartId } from './buy-now-cookie'
import { clearCartId, readCartId } from './cart-cookie'
import { cartDrawerData } from './cart-drawer-data'
import { cartRefusal, requestCartWords } from './cart-refusal'
import { checkoutCartId } from './checkout-context'
import { checkoutErrorMessage } from './checkout-errors'
import { outsideMarket, ownCountries, ownCountriesOf, sellsElsewhere } from './checkout-market'
import type { CheckoutForm } from './checkout-order'
import { redirectAfterCheckout } from './checkout-redirect'
import { repeatCheckoutResult, tooManyFromIp } from './checkout-repeat'
import type { CheckoutResult } from './checkout-result'
import { soldOutResult } from './checkout-sold-out-result'
import { totalChangedResult } from './checkout-total-changed'
import { checkoutDeviceId, tooManyUnpaidFromIp } from './checkout-unpaid-cap'
import { requestConsent } from './consent-cookie'
import { openCheckoutCouriers } from './courier-connections'
import { currentCustomer } from './customer-session'
import { db } from './db'
import { cleanParcelKeys, deliveryForOrder } from './delivery-options'
import { discoveryVisitor } from './discovery-events'
import { isSampleLine } from './editor-sample-cart'
import { hasChatCookie, postChatCartLine } from './inbox'
import { requestMarketId } from './market-catalog'
import { requestChargeCurrency } from './market-pricing'
import { MARKET_HEADERS } from './markets'
import { afterOrderPlaced } from './order-placed-extras'
import { nudgeOutbox } from './outbox'
import { addToOwnCart } from './own-cart'
import {
  storeCheckoutMethods,
  storePaymentFallbacks,
  storePaymentProviders,
  storeUnavailableMethods,
} from './payments'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { checkoutParcels, estimateForPincode, storeCourierQuoter } from './shipping'
import { storeSignIn } from './sign-in-methods'
import { inStore } from './store-context'
import { cartLineFromRust } from './storefront-rs/cart'
import { finishPlaceOrderShadow, startPlaceOrderShadow } from './storefront-rs/place-order-shadow'
import { CheckingOrderError } from './storefront-rs/place-rule'
import { finishPlaceShadow, startPlaceShadow } from './storefront-rs/place-shadow'
import { placeOrderMaybeRust, placeWriteOn } from './storefront-rs/place-write'

const CHECKOUT_CART_RULE = { limit: 10, windowMs: 60_000 }
const CHECKOUT_IP_RULE = { limit: 30, windowMs: 60_000 }
const MAX_GIFT_CARDS = 5 // per checkout; a longer list is code guessing (audit 2026-11-20)

/** Server actions for the cart. The store id comes from the request's hostname, never the client. */

/**
 * Add to cart. A refusal (sold out, the cart limit, a pre-order kept apart #143) comes back as
 * `{ error }` in the shopper's words (`cart-refusal.ts`), since server action errors lose theirs
 * in production; so does an add that put nothing in, the cart already holding the most it may.
 */
export async function addLineAction(
  variantId: string,
  quantity: number,
): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  // `STOREFRONT_RS_ACTIONS=cart`: the Rust server adds it (and Inbox's cart line); null means
  // Next does it here.
  const rust = await cartLineFromRust('cart/add-line', { variantId, quantity })
  if (rust) {
    if (rust.error) return { error: rust.error }
    revalidatePath('/', 'layout')
    return undefined
  }
  const count = Math.max(1, quantity)
  let cartId: string
  let added = 0
  try {
    cartId = await addToOwnCart(storeId, [variantId], async (ctx, id, marketId) => {
      added = await addToCart(ctx, id, variantId, count, { marketId })
    })
  } catch (err) {
    const error = cartRefusal(err, await requestCartWords())
    if (error) return { error }
    throw err
  }
  if (added < 1) return { error: (await requestCartWords()).atMost }
  await chatCartLine(storeId, cartId, 'add', variantId, count)
  revalidatePath('/', 'layout')
  return undefined
}

/** The cart line as Inbox shows it (title from the cart itself), only for a browser that chatted. */
async function chatCartLine(
  storeId: string,
  cartId: string,
  action: 'add' | 'remove' | 'quantity',
  variantId: string,
  quantity: number,
  title?: string,
) {
  if (!(await hasChatCookie())) return
  const name =
    title ??
    (await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)))?.lines.find(
      (l) => l.variantId === variantId,
    )?.productTitle ??
    ''
  await postChatCartLine(storeId, { action, variantId, title: name, quantity, cartId })
}

/**
 * The cart's count and total for an imported Shopify theme's script (its `/cart.js`
 * call is answered from our cart; field names are the ones theme scripts read).
 */
export async function cartCountAction() {
  const storeId = await requestStoreId()
  const cartId = await readCartId()
  const cart = cartId ? await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)) : null
  const open = cart?.status === 'open' ? cart : null
  return { item_count: open?.itemCount ?? 0, total_price: open?.subtotalPaise ?? 0, items: [] }
}

/**
 * The cart drawer's contents (Theme settings → Cart → Drawer): lines, subtotal, free shipping.
 * In the theme editor's canvas an empty cart holds sample lines.
 */
export async function cartDrawerAction() {
  return cartDrawerData(await requestStoreId())
}

export async function setQuantityAction(lineId: string, quantity: number) {
  // The editor's sample lines are a picture: no cart holds them.
  if (isSampleLine(lineId)) return
  // `STOREFRONT_RS_ACTIONS=cart`: the Rust server changes it (and posts Inbox's cart line).
  if (await cartLineFromRust('cart/set-quantity', { lineId, quantity })) {
    revalidatePath('/cart')
    revalidatePath('/', 'layout')
    return
  }
  const storeId = await requestStoreId()
  const cartId = await readCartId()
  if (!cartId) return
  const line = (await hasChatCookie())
    ? (await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)))?.lines.find(
        (l) => l.id === lineId,
      )
    : undefined
  await inStore(storeId, (tx) => setLineQuantity({ storeId, tx }, cartId, lineId, quantity))
  if (line) {
    await chatCartLine(
      storeId,
      cartId,
      quantity <= 0 ? 'remove' : 'quantity',
      line.variantId,
      quantity,
      line.productTitle,
    )
  }
  revalidatePath('/cart')
  revalidatePath('/', 'layout')
}

export type { CheckoutResult } from './checkout-result'

/**
 * Remember who is checking out before the order exists. Without this a cart
 * that is left behind is anonymous and cannot be recovered; with it the
 * merchant can email the shopper their basket back.
 */
export async function captureContactAction(contact: {
  email?: string
  phone?: string
  name?: string
}) {
  const storeId = await requestStoreId()
  const cartId = await checkoutCartId()
  if (!cartId) return
  // The address comes next: couriers opened with the page may have gone idle since.
  after(() => openCheckoutCouriers(storeId))
  await inStore(storeId, (tx) => captureCartContact({ storeId, tx }, cartId, contact))
}

/**
 * Place the order. Returns `{ error }` for things the shopper can fix (an
 * unserviceable PIN code, COD where the courier will not collect); throws
 * for everything else; redirects on success.
 */
export async function checkoutAction(submitted: CheckoutForm): Promise<CheckoutResult> {
  const storeId = await requestStoreId()
  const cartId = await checkoutCartId()
  if (!cartId) redirect('/cart')
  const ip = clientIp(await headers())
  const [byCart, byIp] = await Promise.all([
    rateLimited('checkout-submit:cart', cartId, CHECKOUT_CART_RULE),
    rateLimited('checkout-submit:ip', ip, CHECKOUT_IP_RULE),
  ])
  if (!byCart.ok || !byIp.ok) return { error: checkoutContent.errors.rateLimited }
  // Signed in: the order belongs to the session's customer, whatever email the form carried.
  // A customer who signs in by mobile and has no email yet may type one.
  const me = await currentCustomer(storeId)
  if (!me && (await storeSignIn(storeId)).checkout === 'account_required') {
    redirect('/account/login?return_to=%2Fcheckout')
  }
  const form = me ? { ...submitted, email: me.email ?? submitted.email } : submitted

  /* Contact first: if anything below fails the cart is still recoverable. The latest
     marketing touch rides along so the order credits the email or ad that closed it. */
  const attribution = await readAttribution()
  const visitorId = await discoveryVisitor(storeId)
  const jar = await cookies()
  const shopperConsent = await requestConsent(storeId)
  // A no on the banner: the order keeps no ad click, not even one from another browser.
  const saidYes = shopperConsent.consent
  const adClickDeclined = saidYes !== null && !(saidYes.analytics && saidYes.marketing)
  const ua = (await headers()).get('user-agent')
  await inStore(storeId, async (tx) => {
    await captureCartContact({ storeId, tx }, cartId, {
      email: form.email,
      phone: form.phone,
      name: form.name,
    })
    await setCartAttribution(tx, cartId, attribution)
    if (adClickDeclined) await dropCartAdClick(tx, cartId)
    await setCartVisitor(tx, cartId, visitorId)
    // Pixels: the order copies the cart's tracking. The answer on the banner now decides: a yes
    // taken back keeps the server Purchase off, a yes the collector never stamped (blocked or
    // late beacon) is recorded with this request's browser details, a no records only the no.
    const { installed } = await collectorStore(tx, storeId)
    if (installed) {
      const { consent: answer, stored, bannerVersion } = shopperConsent
      await syncCartMarketingConsent(
        tx,
        cartId,
        {
          consent: answer ? { ...answer, version: stored?.version ?? bannerVersion } : null,
          fbp: jar.get(FBP_COOKIE)?.value,
          fbc: jar.get(FBC_COOKIE)?.value,
          ip,
          ua,
          shareOrder: form.shareOrder === true,
        },
        new Date(),
      )
    }
  })

  // Gift cards are emailed, so a basket of only gift cards has nothing to ship.
  const current = await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId))
  const digitalOnly = !!current?.lines.length && current.lines.every((l) => l.giftCard)
  // Services and downloads too: no courier to ask, no delivery check (placeOrder agrees).
  const nothingShips =
    !!current?.lines.length && current.lines.every((l) => l.giftCard || !l.requiresShipping)
  // An address abroad is priced by its country zone: no Indian courier, no COD (placeOrder agrees).
  const countryCode = checkoutCountry(form.countryCode)
  const abroad = isAbroad(countryCode)
  if (abroad && form.payment === 'cod') return { error: checkoutContent.errors.codAbroad }
  // A market abroad (/us) ships to its own countries only: never a saved Indian address there.
  // India's market ships to India only once other markets sell abroad (`sellsElsewhere`).
  // No market header (the branded checkout host): the market the order is priced in (the page's,
  // else the primary one, as placeOrder takes it) is looked up here, never skipped.
  const ownHeader = (await headers()).get(MARKET_HEADERS.ownCountries)
  const markets = abroad || !ownHeader ? await storeMarkets(db(), storeId) : []
  const own = ownHeader || ownCountriesOf(markets, await requestMarketId())
  const elsewhere = abroad && sellsElsewhere(markets, own)
  if (!nothingShips && outsideMarket(own, countryCode, elsewhere)) {
    const india = ownCountries(own).includes('IN')
    return {
      error: india ? checkoutContent.errors.indiaOnly : checkoutContent.errors.outsideMarket,
    }
  }
  // Cash on delivery is collected by the courier: with nothing to ship there is no one to collect it.
  if (nothingShips && !digitalOnly && form.payment === 'cod') {
    return { error: checkoutContent.errors.codUnavailable }
  }

  /** The delivery window each warehouse's parcel was shown with, stored on the order's parcels. */
  let deliveryEstimates: Record<string, ParcelDeliveryEstimate> = {}
  /* Delivery options app: the snapshot's courier answers price the order (placeOrder checks the
     option still covers the PIN code and refuses COD on a prepaid-only option). */
  const to = { pincode: form.pincode, stateCode: form.stateCode }
  const appQuote = form.deliveryQuote
  const delivery =
    !nothingShips && !abroad && appQuote && form.shippingRate
      ? await inStore(storeId, (tx) =>
          deliveryForOrder(tx, storeId, cartId, to, {
            quoteId: typeof appQuote.quoteId === 'string' ? appQuote.quoteId : null,
            optionId: form.shippingRate as string,
            routeKey: typeof appQuote.routeKey === 'string' ? appQuote.routeKey : null,
            insured: appQuote.insured !== false,
            ...cleanParcelKeys(appQuote.parcelRouteKeys),
          }),
        )
      : null
  if (!nothingShips && delivery) {
    const parcels = await inStore(storeId, (tx) => checkoutParcels(tx, storeId, cartId, to)).catch(
      () => [],
    )
    deliveryEstimates = Object.fromEntries(
      parcels.flatMap((p) => (p.estimate ? [[p.locationId, p.estimate] as const] : [])),
    )
  } else if (!nothingShips && !abroad) {
    // The courier's word on the destination, never the client's. A cached answer makes this cheap.
    const delivery = await inStore(storeId, (tx) => estimateForPincode(tx, storeId, form.pincode))
    if (!delivery.ok) return { error: delivery.error }
    if (!delivery.serviceable)
      return { error: checkoutContent.errors.unserviceable(delivery.pincode) }
    if (form.payment === 'cod' && !delivery.codAvailable) {
      return { error: checkoutContent.errors.codUnavailable }
    }
    const parcels = await inStore(storeId, (tx) =>
      checkoutParcels(tx, storeId, cartId, { pincode: form.pincode, stateCode: form.stateCode }),
    ).catch(() => [])
    deliveryEstimates = Object.fromEntries(
      parcels.flatMap((p) => (p.estimate ? [[p.locationId, p.estimate] as const] : [])),
    )
  }

  // The hourly cap of unpaid checkouts: per IP here, by email, phone and device in placeOrder.
  const locale = (await headers()).get(MARKET_HEADERS.locale) ?? 'en'
  if (await tooManyUnpaidFromIp(storeId, ip, form.payment)) return tooManyFromIp(locale)
  const deviceId = await checkoutDeviceId()

  /* The order and its stock are committed first; the gateway is asked after
     that, so a slow gateway never holds stock locks. A gateway failure leaves
     the order placed and the shopper retries from the thank-you page. */
  // Markets: the page's market prices the order; in another currency only what can charge it.
  const marketId = await requestMarketId()
  const chargeCurrency = await requestChargeCurrency(storeId)
  // A gateway's staff-only sandbox (Velocity on test keys): only a session opened by staff.
  const staff = !!me?.impersonatedBy
  const placed = await inStore(storeId, async (tx) => {
    const providers = await storePaymentProviders(tx, storeId, { staff })
    const provider = providers.find((p) => p.id === form.payment)
    if (!provider) {
      // Enabled but staff only for now: refused here, server-side, whatever the form sent.
      const all = await storePaymentProviders(tx, storeId, { staff: true })
      if (all.some((p) => p.id === form.payment)) return { unavailable: [form.payment] }
      throw new Error(`payment method ${form.payment} is not enabled`)
    }
    if (chargeCurrency && chargeCurrency !== 'INR') {
      const offered = await storeCheckoutMethods(tx, storeId, { currency: chargeCurrency, staff })
      if (!offered.some((m) => m.id === provider.id)) return { notAbroad: true as const }
    }
    // A gateway that refused the store's keys is off checkout: no order, pay another way.
    const unavailable = await storeUnavailableMethods(tx, storeId, providers)
    if (unavailable.includes(provider.id)) return { unavailable }
    // Several gateways on: who to try next if this one cannot open the payment.
    const chain = await storePaymentFallbacks(tx, storeId, providers, provider.id)
    // Abroad, a fallback must charge the market's currency too (never rupees on /us).
    const fallbacks =
      chargeCurrency && chargeCurrency !== 'INR'
        ? chain.filter((f) => f.provider.chargesPresentment === true)
        : chain
    const giftCardIds: string[] = []
    const codes = Array.isArray(form.giftCards) ? form.giftCards.slice(0, MAX_GIFT_CARDS) : []
    for (const code of codes) {
      giftCardIds.push((await findRedeemableGiftCard({ storeId, tx }, code)).id)
    }
    return { provider, fallbacks, giftCardIds }
  })
    .then(async (ready): Promise<PlacedAndPaid | NonNullable<CheckoutResult>> => {
      if ('notAbroad' in ready) {
        const refused: NonNullable<CheckoutResult> = {
          error: checkoutContent.errors.methodNotAbroad,
        }
        return refused
      }
      if ('unavailable' in ready) {
        const refused: NonNullable<CheckoutResult> = {
          error: checkoutContent.errors.gatewayUnavailable,
          unavailable: ready.unavailable,
        }
        return refused
      }
      const { provider, fallbacks, giftCardIds } = ready
      const input: Parameters<typeof placeOrderAndPay>[2] = {
        cartId,
        marketId,
        paymentProvider: provider,
        paymentFallbacks: fallbacks,
        shopperIp: ip,
        checkoutDeviceId: deviceId,
        adClickDeclined,
        giftCardIds,
        // Store credit only ever comes from the signed-in customer's own balance.
        ...(me && form.useStoreCredit === true ? { storeCredit: { customerId: me.id } } : {}),
        // A delivery option id is not a rate row: the app prices it instead.
        shippingRateId: delivery ? null : form.shippingRate || null,
        // Abroad, "Calculated by courier" rates are re-priced (cached or live), never trusted.
        ...(abroad ? { courierQuoter: storeCourierQuoter(storeId) } : {}),
        ...(delivery ? { delivery } : {}),
        deliveryEstimates,
        secret: settingsSecret(),
        orderAgain: form.orderAgain === true,
        // Compared only, inside the order's transaction: a higher charge stops the order.
        shownTotal: form.shownTotal,
        checkout: {
          name: form.name,
          ...(typeof form.firstName === 'string'
            ? { firstName: form.firstName, lastName: form.lastName ?? '' }
            : {}),
          email: form.email,
          phone: form.phone,
          gstin: form.gstin ?? null,
          businessName: form.businessName ?? null,
          note: form.note ?? null,
          courierRequest: form.courierRequest ?? null,
          marketing: form.marketing,
          address: {
            line1: form.line1,
            ...(form.line2 ? { line2: form.line2 } : {}),
            city: form.city,
            stateCode: form.stateCode,
            pincode: form.pincode,
            countryCode,
          },
        },
      }
      // Shadow (off unless STOREFRONT_RS_PLACE_SHADOW=1): Rust's plan for the same input, asked
      // now and compared after the response; it never waits on, slows or fails the order.
      // With STOREFRONT_RS_PLACE=1 Rust writes the order (Next is the backup only while Rust
      // wrote nothing, storefront-rs/place-rule.ts); the shadow plan is then not asked.
      const shadow = placeWriteOn() ? null : startPlaceShadow(input)
      // Step 11 shadow (off unless STOREFRONT_RS_PLACE_ORDER_SHADOW=1): Rust's read-only decision
      // for this Pay press, compared after TS placed, replayed or refused (place-order-shadow.ts).
      const decision = placeWriteOn() ? null : startPlaceOrderShadow(input)
      const order = await placeOrderMaybeRust(storeId, input).catch((err: unknown) => {
        if (decision) after(() => finishPlaceOrderShadow(decision, storeId, { refused: err }))
        throw err
      })
      if (shadow && !order.replayed) {
        after(() => finishPlaceShadow(shadow, storeId, order.orderId))
      }
      if (decision) after(() => finishPlaceOrderShadow(decision, storeId, { placed: order }))
      return order
    })
    .catch(async (err: unknown): Promise<NonNullable<CheckoutResult>> => {
      // Rust may have placed the order and no order was found yet: never placed twice.
      if (err instanceof CheckingOrderError) {
        logger.error('could not confirm the Rust order', { storeId, error: err })
        return { error: checkoutContent.errors.checkingOrder }
      }
      const repeat = repeatCheckoutResult(err, me?.id ?? null, locale)
      if (repeat) return repeat
      const changed = totalChangedResult(err, form.payment, locale)
      if (changed) return changed
      const refused = checkoutErrorMessage(err, form.pincode)
      if (refused !== null) return { error: refused }
      // Sold out between opening the page and Pay: name the item, as the cart has it now.
      if (err instanceof OutOfStock) {
        const now = await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId))
        return soldOutResult(err.variantId, now?.lines ?? [], locale)
      }
      throw err
    })
  if ('error' in placed || 'confirmAgain' in placed) return placed
  const result = placed
  /* The gateway refused the store's API keys (the store's to fix, the owner was told): the shopper
     stays on the payment step with that gateway gone, and the cart keeps pointing at this order,
     so the next Pay writes the same order again with the way they pick (checkout-reopen.ts). */
  if (result.keysRefused) {
    const unavailable = await inStore(storeId, async (tx) =>
      storeUnavailableMethods(tx, storeId, await storePaymentProviders(tx, storeId, { staff })),
    )
    return {
      error: checkoutContent.errors.gatewayUnavailable,
      unavailable: unavailable.includes(form.payment)
        ? unavailable
        : [...unavailable, form.payment],
    }
  }
  // The shopper's own cart is emptied only when it is the one checked out: a Buy it now order
  // (its own cart, `buy-now-cookie.ts`) leaves `wc_cart` exactly as it was.
  if (clearsOwnCart(await readCartId(), cartId)) await clearCartId()
  if ((await readBuyNowCartId()) === cartId) {
    await clearBuyNowCartId((await headers()).get(MARKET_HEADERS.prefix))
  }
  // A second submit of the same cart got the first order back: it was already
  // announced (the outbox row, if any, was written on the first submit only:
  // `placeOrder` returns early on replay, before the workflow step that writes
  // order.placed ever runs).
  if (result.replayed) return await redirectAfterCheckout(result)
  // The address book holds Indian addresses (PIN codes); an address abroad is not added to it.
  if (me && !abroad) {
    // Convenience only: never let the address book block an order that is already placed.
    await inStore(storeId, (tx) => rememberCheckoutAddress({ storeId, tx }, me.id, form)).catch(
      (err) => logger.error('could not save the checkout address', { storeId, error: err }),
    )
  }
  // Marketing automations and a Loyalty points friend link (never fails the order).
  await afterOrderPlaced(storeId, result.orderId)
  // order_placed (and payment_received when paid at checkout: gift cards,
  // capture-at-creation gateways) were already written to the outbox in the
  // same transaction as the order/payment change (placeOrder, applyPaymentStatus).
  // This only wakes the relay so they go out in ~1s instead of up to 5s.
  await nudgeOutbox(storeId)
  await redirectAfterCheckout(result)
}

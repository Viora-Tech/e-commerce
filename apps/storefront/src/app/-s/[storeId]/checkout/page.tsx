import { loadEnv } from '@commerce/config'
import {
  cartAwaitsAnotherMethod,
  cartContact,
  checkoutOriginFor,
  checkoutTextFor,
  getCart,
  listAddresses,
  markCheckoutOpened,
  publishedPolicyLinks,
  storeCheckoutCountries,
  storeCheckoutLook,
  storeCheckoutSettings,
  storeCreditOf,
  storefrontOriginFor,
} from '@commerce/core'
import { defaultCheckoutCountry } from '@commerce/core/checkout-address'
import { initiateCheckoutEventId } from '@commerce/core/pixels'
import { orderSharingOffered } from '@commerce/core/pixels/server'
import { storeMarkets } from '@commerce/db'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import PixelTrack from '@/components/analytics/pixel-track'
import CheckoutForm from '@/components/checkout/checkout-form'
import { emiHintContent } from '@/data/product'
import { saveAccountContact } from '@/lib/account-contact'
import { readBuyNowCartId } from '@/lib/buy-now-cookie'
import { readCartId } from '@/lib/cart-cookie'
import { withThemeLogo } from '@/lib/checkout-look'
import { abroadStorePath, checkoutMarket, sellsElsewhere } from '@/lib/checkout-market'
import { parseCheckoutPay, payQuery } from '@/lib/checkout-pay'
import { checkoutPhoneSetup } from '@/lib/checkout-phone'
import { readCheckoutSession } from '@/lib/checkout-session'
import { requestConsent } from '@/lib/consent-cookie'
import { openCheckoutCouriers } from '@/lib/courier-connections'
import { currentCustomer, isStaffShopper } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { cartDiscountView } from '@/lib/discount-view'
import { storeEmiOffers, storeKeptEmi } from '@/lib/emi-offers'
import { emiConfigWhere } from '@/lib/emi-tiles'
import { requestChargeCurrency } from '@/lib/market-pricing'
import { MARKET_HEADERS } from '@/lib/markets'
import { storeCheckoutMethods, storeOffersEmi, storePaymentMethodRules } from '@/lib/payments'
import { cartDepositTerms } from '@/lib/preorder'
import { priceChangedNote } from '@/lib/price-changed'
import { isPrefetch } from '@/lib/referral-click'
import { storeSignIn } from '@/lib/sign-in-methods'
import { inStore } from '@/lib/store-context'
import { checkoutMethodsFromRust, discountViewFromRust } from '@/lib/storefront-rs/checkout'
import {
  checkoutPageShadowOn,
  shadowCheckoutPage,
} from '@/lib/storefront-rs/checkout-page-shadow'

type Params = {
  params: Promise<{ storeId: string }>
  /**
   * `pay`: the way to pay to open on, from the EMI sheet's "Buy with this plan" (`checkout-pay.ts`).
   * `step`: the step the link asks for (`checkout-sections.ts`); only the shadow reads it here.
   */
  searchParams: Promise<{ pay?: string | string[]; step?: string | string[] }>
}

export default async function CheckoutPage({ params, searchParams }: Params) {
  const { storeId } = await params
  const query = await searchParams
  const pay = parseCheckoutPay(query.pay)
  // On the checkout origin the cart rides in the host-only checkout session; on the store origin it
  // rides in the cart cookie. With a branded checkout origin configured (D-01 phase B) and no
  // session yet, this is the store origin, so bounce through the hand-off rather than serve the
  // checkout form where theme code lives — unless this store has no branded origin (same-origin).
  const session = await readCheckoutSession()
  // Buy it now's own cart (`/checkout/now`, `lib/buy-now-cookie.ts`): its cookie reaches only that
  // address, so plain `/checkout` always checks out the shopper's own cart.
  const buyNowCartId = await readBuyNowCartId()
  if (!session && !buyNowCartId) {
    const subdomain = process.env.CHECKOUT_SUBDOMAIN?.trim()
    if (subdomain) {
      const env = loadEnv(process.env)
      const { checkoutOrigin, storeOrigin } = await inStore(storeId, async (tx) => ({
        storeOrigin: await storefrontOriginFor(tx, storeId, env.STOREFRONT_URL),
        checkoutOrigin: await checkoutOriginFor(tx, storeId, subdomain, env.STOREFRONT_URL),
      }))
      if (checkoutOrigin !== storeOrigin) redirect(`/checkout/start${payQuery(pay)}`)
    }
  }
  const cartId = buyNowCartId ?? session?.cartId ?? (await readCartId())
  const cart = cartId ? await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)) : null
  // A cart whose order waits for another way to pay (its gateway refused the store's keys, or the
  // shopper came back from it unpaid) opens again here: the next Pay writes that same order
  // (`order/checkout-reopen.ts`).
  const reopened =
    cart?.status === 'converted'
      ? await inStore(storeId, (tx) => cartAwaitsAnotherMethod({ storeId, tx }, cart.id))
      : null
  if (!cart || (cart.status !== 'open' && !reopened) || cart.lines.length === 0) redirect('/cart')
  // Checkout drop-off (Abandoned checkouts page): the first time this cart's checkout opened.
  // Never blocks the page.
  await inStore(storeId, (tx) => markCheckoutOpened({ storeId, tx }, cart.id)).catch(
    () => undefined,
  )
  // Markets: a market in another currency (/us) is charged in it, by the ways to pay that can.
  const chargeCurrency = await requestChargeCurrency(storeId)
  // Settings → Customer accounts can require an account: the contact step then signs the
  // shopper in with the store's own codes and providers before anything else (`checkoutAction`
  // refuses an order without one regardless).
  const [
    signIn,
    methods,
    discount,
    me,
    deposit,
    settings,
    policies,
    look,
    emiApp,
    methodRules,
    countries,
    markets,
  ] = await Promise.all([
    storeSignIn(storeId),
    // A gateway's staff-only sandbox (Velocity on test keys) shows to the store's staff alone.
    // Rust first while `STOREFRONT_RS_ACTIONS` names `checkout`; Next reads them when it hands back.
    isStaffShopper(storeId).then(
      async (staff) =>
        (await checkoutMethodsFromRust(chargeCurrency)) ??
        inStore(storeId, (tx) =>
          storeCheckoutMethods(tx, storeId, { currency: chargeCurrency, staff }),
        ),
    ),
    inStore(storeId, (tx) => cartContact({ storeId, tx }, cart.id)).then(async (contact) => {
      const fromRust = await discountViewFromRust(contact)
      return fromRust !== undefined ? fromRust : cartDiscountView(cart, contact)
    }),
    currentCustomer(storeId),
    inStore(storeId, (tx) => cartDepositTerms(tx, storeId, cart.id)),
    inStore(storeId, (tx) => storeCheckoutSettings({ tx, storeId })),
    inStore(storeId, (tx) => publishedPolicyLinks({ tx, storeId })),
    inStore(storeId, (tx) => storeCheckoutLook({ tx, storeId })).then((l) =>
      withThemeLogo(storeId, l),
    ),
    inStore(storeId, (tx) => storeEmiOffers(tx, storeId)),
    inStore(storeId, (tx) => storePaymentMethodRules(tx, storeId)),
    // The Country picker: India plus every country a shipping zone covers.
    inStore(storeId, (tx) => storeCheckoutCountries(tx)),
    // The store's markets (enabled or not): with markets abroad, India's checkout is India only.
    storeMarkets(db(), storeId),
  ])
  const requestHeaders = await headers()
  const own = requestHeaders.get(MARKET_HEADERS.ownCountries)
  // A market abroad (/us): only its own countries, no saved Indian addresses, no EMI line.
  // India's market: India only once other markets sell abroad (their catalogs, their prices).
  const elsewhere = sellsElsewhere(markets, own)
  const market = checkoutMarket({
    ownCountries: own,
    marketCountry: requestHeaders.get(MARKET_HEADERS.country),
    offered: countries,
    sellsElsewhere: elsewhere,
  })
  // The couriers are asked for prices once the PIN code is in: be connected by then.
  if (!market.abroad) after(() => openCheckoutCouriers(storeId))
  // Signed in: the checkout has a contact from the start, so one left here can be recovered even
  // when no field is touched (leaving a field is what saves it otherwise).
  if (me && !isPrefetch(requestHeaders)) after(() => saveAccountContact(storeId, cart.id, me))
  // "Shipping outside India?": the same cart in the shopper's country store, or the store abroad.
  const abroadStore = elsewhere
    ? abroadStorePath(markets, own, requestHeaders.get('x-visitor-country'))
    : null
  // The EMI line under the total: the EMI app's own offer once installed (`emiOffers` below), else
  // the older hint's common card tenures.
  // EMI (Snapmint, card EMI) is an Indian way to pay: none on a market abroad.
  const emiMinPaise = market.abroad
    ? null
    : emiApp.installed
      ? null
      : (await inStore(storeId, (tx) => storeOffersEmi(tx, storeId)))
        ? emiHintContent.minPricePaise
        : null
  // EMI & pay later's plans line in the payment step (its Checkout switch); India only.
  const emiOffers =
    market.abroad || !emiApp.config ? null : emiConfigWhere(await storeKeptEmi(storeId), 'checkout')
  // A signed-in shopper checks out as themselves, with their address book to pick from. The
  // book holds Indian addresses (PIN codes), so a market abroad offers none of them.
  const addresses =
    me && !market.abroad
      ? await inStore(storeId, (tx) => listAddresses({ storeId, tx }, me.id))
      : []
  // Their store credit, offered in the summary; a guest has none to see.
  const storeCreditPaise = me
    ? (await inStore(storeId, (tx) => storeCreditOf({ storeId, tx }, me.id, 1))).balancePaise
    : 0
  const itemCount = cart.lines.reduce((n, l) => n + l.quantity, 0)
  // Settings → Checkout → Checkout content (#158): the store's wording in the shopper's language.
  const text = checkoutTextFor(settings.content, requestHeaders.get(MARKET_HEADERS.locale) ?? 'en')
  // "Share this order with our advertising partners": only when the store sends Purchase to an
  // ad pixel server side, and not when the banner already has their yes to marketing.
  const { consent } = await requestConsent(storeId)
  const orderSharing = await inStore(storeId, async (tx) => {
    if (!(await orderSharingOffered(tx, storeId))) return false
    return consent?.marketing !== true
  })
  // A new address opens in the shopper's market country, or the country they browse from.
  const defaultCountry = defaultCheckoutCountry(
    requestHeaders.get(MARKET_HEADERS.country),
    market.countries,
    requestHeaders.get('x-visitor-country'),
  )
  // The phone code step (Settings → Checkout): a guest, ordering something to deliver in India.
  const phoneCode =
    !settings.phoneCode ||
    me ||
    market.abroad ||
    defaultCountry !== 'IN' ||
    cart.lines.every((l) => l.giftCard)
      ? null
      : await checkoutPhoneSetup(
          storeId,
          cart.id,
          requestHeaders.get(MARKET_HEADERS.locale) ?? 'en',
        ).catch(() => null)
  const formProps = {
    cart,
    methods,
    discount,
    customer: me,
    addresses,
    storeCreditPaise,
    deposit,
    settings,
    text,
    priceChangedNote: priceChangedNote(requestHeaders.get(MARKET_HEADERS.locale)),
    methodRules,
    phoneCode,
    countries: market.countries,
    defaultCountry,
    abroadStore,
    orderSharing,
    policies,
    look,
    emiMinPaise,
    emiOffers,
    pay: market.abroad ? null : pay,
    returned: reopened?.why
      ? {
          provider: reopened.provider,
          why: reopened.why,
          locale: requestHeaders.get(MARKET_HEADERS.locale) ?? 'en',
        }
      : null,
    signIn: { methods: signIn.methods, checkout: signIn.checkout, options: signIn.options },
  }
  // Step 10 in shadow (off unless STOREFRONT_RS_CHECKOUT_PAGE_SHADOW=1): Rust draws the same page
  // from these props after the shopper has it; nothing here waits on it.
  if (checkoutPageShadowOn() && !isPrefetch(requestHeaders)) {
    // `useSearchParams().get('step')`: the first value.
    const step = Array.isArray(query.step) ? query.step[0] : query.step
    after(() => shadowCheckoutPage(storeId, requestHeaders, formProps, step ?? null))
  }
  return (
    <>
      {/* Pixels app: InitiateCheckout, one per cart (`ic_<cartId>`). */}
      <PixelTrack
        event={{
          name: 'InitiateCheckout',
          eventId: initiateCheckoutEventId(cart.id),
          valuePaise: cart.subtotalPaise,
          contentIds: cart.lines.map((l) => l.variantId),
          numItems: itemCount,
        }}
      />
      <CheckoutForm
        // Signing in on the contact step comes back here as a different shopper: start afresh.
        key={me?.id ?? 'guest'}
        {...formProps}
      />
    </>
  )
}

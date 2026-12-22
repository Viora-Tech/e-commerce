import { loadEnv } from '@commerce/config'
import {
  payPath as buildPayPath,
  canPayAnotherWay,
  canViewOrder,
  checkoutBackPath,
  GIFT_CARD_PROVIDER,
  installedApps,
  isSplitTender,
  orderParcelsView,
  orderRefWhere,
  orderViewToken,
  postPurchaseView,
  STORE_CREDIT_PROVIDER,
  shopperOrderActions,
  storeCheckoutLook,
  storefrontOriginFor,
  unpaidCheckoutAttempt,
  variantImageUrls,
  verifyOrderViewToken,
} from '@commerce/core'
import { OPEN_ATTEMPT_STATUSES } from '@commerce/core/order-status'
import { noSaleReason, purchaseEventId } from '@commerce/core/pixels/server'
import { getRegistries } from '@commerce/core/registries'
import { address, giftCard, order, orderLine, payment, shipment, withStore } from '@commerce/db'
import type { CheckoutSession } from '@commerce/payments'
import type { Tracking } from '@commerce/shipping'
import { desc, eq, inArray, sql } from 'drizzle-orm'
import { notFound, redirect } from 'next/navigation'
import { after } from 'next/server'
import OrderHelpPanel from '@/components/account/order-help-panel'
import ExperimentBeacon from '@/components/analytics/experiment-beacon'
import GooglePurchase from '@/components/analytics/google-purchase'
import PixelTrack from '@/components/analytics/pixel-track'
import CheckoutBalance from '@/components/checkout/checkout-balance'
import ChooseAnotherPayment from '@/components/checkout/choose-another-payment'
import PostPurchaseHost from '@/components/checkout/post-purchase-host'
import ThankYouTemplate from '@/components/checkout/thank-you'
import { requestCartDrawer } from '@/lib/cart-upsell-request'
import { withThemeLogo } from '@/lib/checkout-look'
import { currentCustomer } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { discoveryVisitor, recordDiscoveryOrder } from '@/lib/discovery-events'
import { experimentsEnabled, requestExperiments } from '@/lib/experiments'
import { selfServiceBlocks } from '@/lib/order-help'
import { orderPageToken } from '@/lib/order-view-cookie'
import { shopperParcels } from '@/lib/parcels'
import { payAnotherWayAction } from '@/lib/payment-actions'
import { payOnlineGateway } from '@/lib/payments'
import { balanceView, storePreorderPolicy } from '@/lib/preorder'
import { BACK_QUERY, WAIT_QUERY } from '@/lib/returned-payment'
import { abPurchaseMeasured } from '@/lib/rollout-ab'
import { inStore } from '@/lib/store-context'

/** Attempts still waiting on the shopper or the gateway. */
const OPEN_STATUSES: ReadonlySet<string> = new Set(OPEN_ATTEMPT_STATUSES)

type Params = {
  params: Promise<{ storeId: string; number: string }>
  /**
   * `again=1`: the shopper checked out the same items again and is on their open draft.
   * `back=1`, `wait=1`: from a gateway's page, unpaid or still to confirm (`returned-payment.ts`).
   */
  searchParams: Promise<{ t?: string; again?: string; back?: string; wait?: string }>
}

export default async function ThankYouPage({ params, searchParams }: Params) {
  const { storeId, number } = await params
  // The proxy moved `?t=` into a cookie for this page (`lib/order-token-swap.ts`).
  const query = await searchParams
  const token = await orderPageToken(query.t)
  const env = loadEnv(process.env)
  const me = await currentCustomer(storeId)
  const data = await inStore(storeId, async (tx) => {
    const [o] = await tx
      .select()
      .from(order)
      // `2441`, or `D57` for an unpaid checkout kept as a draft (also once it is an order).
      .where(orderRefWhere(number) ?? sql`false`)
    if (!o) return null
    // Either a signed-in customer who owns the order, or a valid, unguessable
    // per-order token — never the sequential order number alone.
    const ownedBySession = !!me && o.customerId === me.id
    const verified = token ? verifyOrderViewToken(token, env.SETTINGS_SECRET) : null
    const validForThisOrder = !!verified?.ok && verified.orderId === o.id
    if (!ownedBySession && !validForThisOrder) return null
    const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, o.id))
    const pays = await tx.select().from(payment).where(eq(payment.orderId, o.id))
    const cardPays = pays.filter((p) => p.provider === GIFT_CARD_PROVIDER)
    const cardIds = cardPays.map((p) => p.providerPaymentId).filter((id): id is string => !!id)
    const cards = cardIds.length
      ? await tx
          .select({ id: giftCard.id, last: giftCard.lastCharacters })
          .from(giftCard)
          .where(inArray(giftCard.id, cardIds))
      : []
    const giftCards = cardPays.map((p) => ({
      id: p.id,
      last: cards.find((c) => c.id === p.providerPaymentId)?.last ?? '',
      amountPaise: p.amountPaise,
    }))
    // Store credit spent on the order: held while the gateway is paid, then captured. A hold
    // given back (the order was cancelled unpaid) no longer counts.
    const storeCreditPaise = pays
      .filter(
        (p) =>
          p.provider === STORE_CREDIT_PROVIDER &&
          (p.status === 'pending' || p.status === 'captured' || p.status === 'refunded'),
      )
      .reduce((sum, p) => sum + p.amountPaise, 0)
    // The latest checkout attempt: a failed one offers "Retry payment".
    const newest = (a: (typeof pays)[number], b: (typeof pays)[number]) =>
      b.attempt - a.attempt || (b.id > a.id ? 1 : -1)
    const pay = pays
      .filter((p) => !isSplitTender(p.provider) && p.purpose === 'order')
      .sort(newest)[0]
    // A deposit pre-order's balance, with its open attempt (a transfer shows its instructions).
    const balance = balanceView(o, await storePreorderPolicy(tx, storeId))
    const balanceAttempt = pays
      .filter((p) => p.purpose === 'balance' && OPEN_STATUSES.has(p.status))
      .sort(newest)[0]
    const variantIds = lines.flatMap((l) => (l.variantId ? [l.variantId] : []))
    const images = await variantImageUrls({ storeId, tx }, variantIds)
    const look = await storeCheckoutLook({ storeId, tx })
    const [shipTo] = o.shippingAddressId
      ? await tx.select().from(address).where(eq(address.id, o.shippingAddressId))
      : []
    // The latest courier shipment: its status moves the progress bar, its link is "Track your order".
    const [ship] = await tx
      .select({
        status: shipment.status,
        trackingUrl: shipment.trackingUrl,
        tracking: shipment.tracking,
      })
      .from(shipment)
      .where(eq(shipment.orderId, o.id))
      .orderBy(desc(shipment.createdAt))
      .limit(1)
    const trackingUrl =
      ship?.trackingUrl ?? (ship?.tracking as Tracking | null | undefined)?.trackingUrl ?? null
    // A transfer still waiting: offer the store's gateway as well (issue 1010).
    const transferOpen =
      o.paymentMethod === 'manual' &&
      (o.status === 'open' || o.status === 'draft') &&
      !o.checkoutPaidAt &&
      !!pay &&
      OPEN_STATUSES.has(pay.status)
    // A cash on delivery order staff asked to pay online (no courier takes COD here), still unpaid.
    const codAsked =
      o.paymentMethod === 'cod' &&
      o.status === 'open' &&
      !o.checkoutPaidAt &&
      o.payOnlineRequestedAt !== null &&
      o.fulfillmentStatus === 'unfulfilled'
    const canPayOnline =
      transferOpen || codAsked ? !!(await payOnlineGateway(tx, storeId, o.isTest)) : false
    // A cart's checkout not paid yet opens again, with every way to pay.
    const canReopen = unpaidCheckoutAttempt(o, [...pays].sort(newest)) !== null
    // Snapmint did not take a staff order: the same order can go to the store's other gateway.
    const canPayAnother =
      !canReopen &&
      canPayAnotherWay(o, pay) &&
      !!(await payOnlineGateway(tx, storeId, o.isTest, pay?.provider))
    return {
      canPayOnline,
      canReopen,
      canPayAnother,
      codPayOnline: codAsked && canPayOnline,
      // A replacement, all store credit or a staff order: Meta hears of no Purchase from here
      // either (the server job skips it for the same reason).
      noSale: (await noSaleReason(tx, storeId, o)) !== null,
      owned: ownedBySession,
      shipmentStatus: ship?.status ?? null,
      trackingUrl,
      order: o,
      lines,
      pay,
      giftCards,
      storeCreditPaise,
      balance,
      balanceAttempt,
      images,
      look,
      shipTo: shipTo ?? null,
      parcels: shopperParcels(await orderParcelsView(tx, o.id)),
      // Cancel and Change address before it ships, when the shop has them on.
      selfService: o.status === 'open' ? await shopperOrderActions({ storeId, tx }, o.id) : null,
    }
  })

  if (!data) notFound()
  // Not paid yet: an unpaid checkout kept as a draft is no purchase for pixels or A/B tests.
  const isDraft = data.order.status === 'draft'
  // Links installed apps add, e.g. a signed "Download invoice".
  const links = await getRegistries().orderLinks(
    await installedApps(db(), storeId),
    {
      storeId,
      inStore: (fn) => withStore(db(), storeId, fn),
      settingsSecret: env.SETTINGS_SECRET,
      // Links apps build open on this store's own domain (STOREFRONT_URL is the fallback).
      storefrontUrl: await inStore(storeId, (tx) =>
        storefrontOriginFor(tx, storeId, env.STOREFRONT_URL),
      ),
      surface: 'storefront',
    },
    data.order.id,
  )
  // Reuses the incoming token when it is valid for this order, so "Pay now" doesn't mint a
  // fresh token on every render; a signed-in owner without one (or with a stale one) gets a
  // new one. The page's actions prove access with it (`lib/order-access.ts`).
  const tokenFits =
    !!token &&
    canViewOrder(
      { id: data.order.id, customerId: null },
      { customerId: null, token },
      env.SETTINGS_SECRET,
    )
  const payToken = tokenFits ? token : orderViewToken(data.order.id, env.SETTINGS_SECRET)
  const checkoutPath = data.canReopen ? checkoutBackPath(data.order.number, payToken) : null
  // Back from a gateway's page unpaid, on a return it did not sign: this page knew the shopper.
  if (checkoutPath && query[BACK_QUERY] === '1') redirect(checkoutPath)
  // Cart drawer & upsells app: add to this order in one tap (unpaid cash on delivery only).
  const cartDrawer = isDraft ? null : await requestCartDrawer(storeId)
  const postPurchase = cartDrawer?.config.postPurchase.enabled
    ? await inStore(storeId, (tx) =>
        postPurchaseView({ storeId, tx }, cartDrawer.config.postPurchase, data.order),
      )
    : null
  const selfBlocks = selfServiceBlocks(data.selfService, '')
  // A purchase for the store's A/B tests (the GrowthBook app and A/B rollouts), after a yes to
  // analytics.
  const measured =
    ((await requestExperiments(storeId)).visitorId !== null &&
      (await experimentsEnabled(storeId))) ||
    (await abPurchaseMeasured(storeId))
  // Search & discovery: the funnel's last step, when this browser added from a search or a
  // recommendation in the last 30 minutes (a reload within the window is not counted again).
  const discoveryShopper = data.order.isTest || isDraft ? null : await discoveryVisitor(storeId)
  if (discoveryShopper) after(() => recordDiscoveryOrder(storeId, discoveryShopper))
  return (
    <>
      {measured && !isDraft ? <ExperimentBeacon order={data.order.id} /> : null}
      {/* Pixels app: the browser Purchase (ord_<orderId>); only a real new sale counts. */}
      {data.order.isTest || isDraft || data.noSale ? null : (
        <PixelTrack
          event={{
            name: 'Purchase',
            eventId: purchaseEventId(data.order.id),
            valuePaise: data.order.totalPaise,
            contentIds: data.lines.flatMap((l) => (l.variantId ? [l.variantId] : [])),
            numItems: data.lines.reduce((n, l) => n + l.quantity, 0),
          }}
        />
      )}
      {/* Google tag (GA4 / Ads): the same real new sales, once per order, after consent. */}
      {data.order.isTest || isDraft || data.noSale ? null : (
        <GooglePurchase
          order={{
            id: data.order.id,
            number: data.order.number,
            totalPaise: data.order.totalPaise,
            lines: data.lines.map((l) => ({
              variantId: l.variantId,
              quantity: l.quantity,
              unitPricePaise: l.unitPricePaise,
            })),
          }}
        />
      )}
      <ThankYouTemplate
        viewToken={payToken}
        order={data.order}
        lines={data.lines}
        payment={data.pay}
        giftCards={data.giftCards}
        storeCreditPaise={data.storeCreditPaise}
        links={links}
        payPath={buildPayPath(data.order.number, payToken)}
        canPayOnline={data.canPayOnline}
        codPayOnline={data.codPayOnline}
        another={
          checkoutPath ? (
            <ChooseAnotherPayment href={checkoutPath} />
          ) : data.canPayAnother ? (
            <ChooseAnotherPayment
              action={payAnotherWayAction.bind(null, data.order.number, payToken)}
            />
          ) : null
        }
        paidAtGateway={query[WAIT_QUERY] === '1'}
        checkedOutAgain={isDraft && query.again === '1'}
        extra={
          <>
            {postPurchase ? (
              <PostPurchaseHost
                data={postPurchase}
                orderNumber={data.order.number}
                viewToken={payToken}
              />
            ) : null}
            {selfBlocks.length > 0 ? (
              <OrderHelpPanel
                blocks={selfBlocks}
                orderNumber={data.order.number}
                viewToken={payToken}
                current={
                  data.shipTo && {
                    name: data.shipTo.name,
                    phone: data.shipTo.phone,
                    line1: data.shipTo.line1,
                    line2: data.shipTo.line2,
                    city: data.shipTo.city,
                    stateCode: data.shipTo.stateCode,
                    pincode: data.shipTo.pincode,
                  }
                }
              />
            ) : null}
          </>
        }
        look={await withThemeLogo(storeId, data.look)}
        images={data.images}
        shipTo={data.shipTo}
        parcels={data.parcels}
        shipmentStatus={data.shipmentStatus}
        track={
          data.trackingUrl
            ? { href: data.trackingUrl, external: true }
            : data.owned && !isDraft
              ? { href: `/account/orders/${data.order.number}`, external: false }
              : null
        }
        balance={
          data.balance ? (
            <CheckoutBalance
              orderNumber={data.order.number}
              viewToken={payToken}
              balance={data.balance}
              session={data.balanceAttempt?.checkoutSession as CheckoutSession | null | undefined}
            />
          ) : null
        }
      />
    </>
  )
}

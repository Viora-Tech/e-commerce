/** SOURCE OF TRUTH: createOrder (the checkout step)
 * WHAT:  The step that writes the order: totals, payment fee, pre-order deposit, per-parcel GST,
 *        order lines and fulfillment orders, inside placeOrder's transaction.
 * WHY:   Split from place-order.ts (#973) to keep the workflow file readable; placeOrder runs it.
 */
import {
  newId,
  type OrderDeliveryRoute,
  order,
  orderLine,
  orderNote,
  type ParcelDeliveryEstimate,
  store,
} from '@commerce/db'
import { minorDigits } from '@commerce/money'
import { eq } from 'drizzle-orm'
import { isAbroad, taxRegimeFor } from '../checkout/address-abroad'
import { tagsForRisk } from '../cod-rto/risk'
import { applyDiscount } from '../discounts/evaluate'
import { recordDiscountUses, releaseOrderDiscountUses } from '../discounts/usage'
import { chargedPricing, orderPresentment } from '../markets/order-presentment'
import { storeMarketPricing } from '../markets/rates'
import { insertOutboxEvent } from '../outbox/write'
import { applyPaymentAdjustment } from '../payments/adjustments'
import { parsePaymentSettings } from '../payments/settings'
import { computeDepositFromSettings } from '../preorder/deposit'
import { preorderNoteText } from '../preorder/note'
import { resolveShipDate } from '../preorder/settings'
import { parsePreorderStoreSettings } from '../preorder/store-settings'
import { StoreAddressSchema } from '../settings/general'
import { saveParcelIds } from '../shipping/delivery-options/booking'
import { rateRowId } from '../shipping/local-options'
import { primaryRateId } from '../shipping/profiles'
import { storeExportMode } from '../tax/export-mode'
import { computeOrderGst } from '../tax/gst'
import { parseStoreTax } from '../tax/settings'
import type { WorkflowStep } from '../workflow/run'
import { paysOnlineAtCheckout } from './aggregate-status'
import { upsertCheckoutCustomer } from './checkout-customer'
import { CHECKED_OUT_AGAIN_NOTE } from './checkout-draft'
import { PAID_AFTER_RETURN_NOTE, PAID_ANOTHER_WAY_NOTE } from './checkout-reopen'
import { COURIER_REQUEST_TAG, cleanCourierRequest, courierRequestNote } from './courier-request'
import { draftPlaceholder } from './draft-ref'
import { createFulfillmentOrders, deleteFulfillmentOrders } from './fulfillment-orders'
import { takeDraftNumber, takeOrderNumber } from './order-number'
import { parcelRouteFor } from './parcel-rule-split'
import { taxParcels } from './parcel-tax'
import { lineGstRate, paymentAdjustmentFor, sumPaise } from './place-order-rules'
import type { State } from './place-order-types'

/**
 * Insert the order, its lines and its parcels (fulfillment orders) with the money and GST worked
 * out here on the server, plus the outbox event and the discount uses. Compensation deletes them.
 */
/**
 * A split cart's parcel window as the Delivery options engine priced it (the same dates the
 * checkout card added up), so the order's parcels never disagree with the card (#1781 item 11).
 * Null: no engine route for this parcel; the courier estimate checkout sent is used instead.
 */
function parcelPromise(
  delivery: OrderDeliveryRoute | null | undefined,
  parcel: State['parcels'][number],
  variantOf: (key: string) => string | undefined,
): ParcelDeliveryEstimate | null {
  // Two parcels at one location (a split by product rules): each its own route's dates.
  const p = parcelRouteFor(delivery, parcel, variantOf)
  return p?.promisedEarliest && p.promisedLatest
    ? { earliest: p.promisedEarliest, latest: p.promisedLatest }
    : null
}

export const createOrder: WorkflowStep<State> = {
  name: 'createOrder',
  async run({
    ctx,
    lines,
    parcels,
    input,
    discount: applied,
    cartAttribution,
    cartVisitorId,
    cartTracking,
    cartMarketId,
    shipping,
    delivery,
    backupRateId,
    contact,
    risk,
    draft,
    reserved,
    rewrite,
  }) {
    const { customerId, shippingAddressId } = input.checkout
      ? await upsertCheckoutCustomer(ctx, input.checkout, contact, input.secret)
      : { customerId: null, shippingAddressId: null }
    // The store's settings are only read here: the number comes from `store_counter`, so the
    // checkout no longer holds the store row locked until it commits (0177).
    const [s] = await ctx.tx
      .select({
        payments: store.payments,
        address: store.address,
        gstRatePercent: store.gstRatePercent,
        apps: store.apps,
        preorder: store.preorder,
      })
      .from(store)
      .where(eq(store.id, ctx.storeId))
    if (!s) throw new Error(`store ${ctx.storeId} not visible in context`)
    const storePreorderNote = parsePreorderStoreSettings(s.preorder).note
    const storeTax = parseStoreTax(s.apps)
    // An unpaid checkout kept as a draft takes a draft number (#D57), or keeps the one of the
    // shopper's open draft it is used again for; the order number waits for the money.
    const draftNumber = draft
      ? (draft.reuse?.draftNumber ?? (await takeDraftNumber(ctx.tx, ctx.storeId)))
      : null
    // The cart's own order written again (another way to pay) keeps its number.
    const orderNumber =
      draftNumber !== null
        ? draftPlaceholder(draftNumber)
        : rewrite && !rewrite.wasDraft
          ? rewrite.number
          : await takeOrderNumber(ctx.tx, ctx.storeId)
    const now = new Date()
    const subtotalPaise = sumPaise(lines)
    // Discount first, then the payment-method fee or discount on what is left.
    // Both are applied server-side here; the checkout preview is only a hint.
    // A free-shipping discount zeroes the rate here (applyDiscount).
    const { discountPaise, shippingPaise, discountedSubtotalPaise } = applyDiscount(
      subtotalPaise,
      shipping?.pricePaise ?? 0,
      applied,
    )
    // Markets: the checkout page's market (else the cart's) prices the order in its currency.
    const wantedMarket = input.marketId !== undefined ? input.marketId : cartMarketId
    const markets = wantedMarket ? await storeMarketPricing(ctx.tx) : null
    // Only a market the store has (a stale header never breaks the order's market reference).
    const marketId = wantedMarket && markets?.has(wantedMarket) ? wantedMarket : null
    const pricing = marketId ? chargedPricing(markets?.get(marketId) ?? null) : null
    // The UPI / bank transfer discount is an Indian one: a transfer abroad never takes it.
    const chargedAbroad = pricing !== null && minorDigits(pricing.currency) === 2
    const adjustment =
      chargedAbroad && input.paymentProvider.id === 'manual'
        ? null
        : paymentAdjustmentFor(
            input.paymentProvider.id,
            parsePaymentSettings(s.payments).adjustments[input.paymentProvider.id],
            shipping,
          )
    const { adjustmentPaise, totalPaise: afterAdjustment } = applyPaymentAdjustment(
      discountedSubtotalPaise,
      adjustment,
    )
    const totalPaise = afterAdjustment + shippingPaise
    /* Listed prices include GST, so the tax is split out of the total rather
       than added to it; the shopper pays the same either way. Shipping is
       charged GST-inclusive too and is not a reduction: it lands in the
       "charges" part of the total, which follows the principal supply's rate
       (a composite supply), exactly like the COD fee. */
    /*
     * Each pre-order line's own deposit rule decides what is charged now vs.
     * later; everything else (shipping, non-pre-order items, tax) is charged
     * in full today. `full` mode pre-order lines defer nothing. Deposits are
     * computed against the line's list price (unit price * quantity),
     * ignoring the order-level discount split: PR2 (balance collection) can
     * refine this once it has to reconcile a partial refund against a
     * discounted deposit; for now the deposit is always a fraction of the
     * undiscounted line, which only ever *overstates* what is charged now.
     */
    const preorderLines = lines.filter((l) => l.preorder.enabled && !l.giftCard)
    const balanceDuePaise = preorderLines.reduce((sum, l) => {
      const { balancePaise } = computeDepositFromSettings(
        l.quantity * l.unitPricePaise,
        l.preorder,
        l.quantity,
      )
      return sum + balancePaise
    }, 0)
    const depositPaise = preorderLines.reduce((sum, l) => {
      const { depositPaise: dep } = computeDepositFromSettings(
        l.quantity * l.unitPricePaise,
        l.preorder,
        l.quantity,
      )
      return sum + dep
    }, 0)
    const courierRequest = cleanCourierRequest(input.checkout?.courierRequest)
    const tags = [
      ...(preorderLines.length > 0 ? ['pre-order'] : []),
      ...(courierRequest ? [COURIER_REQUEST_TAG] : []),
    ]
    const storeAddress = StoreAddressSchema.safeParse(s.address ?? {})
    // The GSTIN of the location the goods ship from decides CGST + SGST or IGST (tax/origin.ts).
    const grossOf = (key: string, quantity: number) =>
      quantity * (lines[Number(key)]?.unitPricePaise ?? 0)
    const storeState = storeAddress.success ? storeAddress.data.state : null
    // An export (address abroad) has no Indian GST state; under a LUT it carries no GST at all.
    const countryCode = input.checkout?.address.countryCode
    const abroad = isAbroad(countryCode)
    const mode = abroad ? await storeExportMode(ctx.tx, ctx.storeId) : null
    const taxRegime = taxRegimeFor(countryCode, mode)
    const zeroRated = taxRegime === 'export_lut'
    const shipToState = abroad ? null : (input.checkout?.address.stateCode ?? null)
    // Each parcel splits its own GST from its GSTIN; the order's is their sum (parcel-tax.ts).
    const billed = await taxParcels(ctx.tx, {
      parcels,
      lineOf: (key, quantity) => {
        const line = lines[Number(key)]
        return {
          grossPaise: grossOf(key, quantity),
          ratePercent: line && !zeroRated ? lineGstRate(line, s.gstRatePercent, storeTax) : 0,
        }
      },
      discountPaise,
      adjustmentPaise,
      shippingPaise,
      shipToState,
      storeState,
    })
    const origin = billed.origin
    const tax =
      billed.tax ??
      computeOrderGst({
        lines: lines.map((l) => ({
          grossPaise: l.quantity * l.unitPricePaise,
          ratePercent: zeroRated ? 0 : lineGstRate(l, s.gstRatePercent, storeTax),
        })),
        totalPaise,
        reductionPaise: discountPaise + Math.max(0, -adjustmentPaise),
        shipToState,
        storeState: origin.stateCode,
      })
    const presentment = orderPresentment(pricing, {
      lines,
      subtotalPaise,
      shippingPaise,
      discountPaise,
      taxPaise: tax.taxPaise,
      totalPaise,
    })
    const values = {
      storeId: ctx.storeId,
      number: orderNumber,
      status: draft ? ('draft' as const) : ('open' as const),
      ...(draft
        ? {
            draftNumber,
            draftSource: 'checkout' as const,
            draftExpiredAt: null,
            // The draft holds what reserveStock reserved, until the unpaid window ends.
            draftReserved: reserved.length > 0 ? reserved : null,
            reservedUntil:
              reserved.length > 0 ? new Date(now.getTime() + draft.holdMinutes * 60_000) : null,
            lastActivityAt: now,
            placedAt: now,
          }
        : rewrite?.wasDraft
          ? // The shopper's draft becomes the order (cash on delivery): no hold, placed now.
            { draftReserved: null, reservedUntil: null, placedAt: now, lastActivityAt: now }
          : {}),
      subtotalPaise,
      taxPaise: tax.taxPaise,
      taxBreakdown: tax,
      taxRegime,
      gstRegistrationId: origin.gstRegistrationId,
      taxOrigin: origin,
      shippingPaise,
      // A delivery option has no rate row: only a backup order points at its zone rate.
      // A rate joined from several profiles keeps its first part here; the snapshot has all.
      shippingRateId: delivery
        ? backupRateId && primaryRateId(backupRateId)
        : shipping
          ? rateRowId(shipping.rateId, primaryRateId)
          : null,
      shippingRateName: shipping?.name ?? null,
      shipping: shipping
        ? {
            rateId: shipping.rateId,
            rateName: shipping.name,
            zoneId: shipping.zoneId,
            zoneName: shipping.zoneName,
            listPricePaise: shipping.listPricePaise,
            pricePaise: shippingPaise,
            codSurchargePaise: shipping.codSurchargePaise,
            minTransitDays: shipping.minTransitDays,
            maxTransitDays: shipping.maxTransitDays,
            ...(shipping.parts && !delivery
              ? {
                  profiles: shipping.parts.map((p) => ({
                    profileId: p.profileId,
                    profileName: p.profileName,
                    rateId: p.rateId,
                    rateName: p.name,
                    zoneId: p.zoneId,
                    zoneName: p.zoneName,
                    pricePaise: p.pricePaise,
                  })),
                }
              : {}),
            ...(delivery ? { delivery } : {}),
            ...(shipping.local && !delivery ? { local: shipping.local } : {}),
            ...(shipping.courier && !delivery ? { courier: shipping.courier } : {}),
          }
        : null,
      paymentAdjustmentPaise: adjustmentPaise,
      paymentAdjustmentLabel: adjustmentPaise ? (adjustment?.label ?? null) : null,
      discountId: applied?.discount.id ?? null,
      discountCode: applied?.discount.code ?? null,
      discountLabel: applied ? applied.label : null,
      discountPaise,
      totalPaise,
      customerId,
      shippingAddressId,
      // As typed (the customer row is keyed on the lower-cased one); null when optional and blank.
      email: input.checkout?.email.trim() || null,
      phone: contact?.phone ?? input.checkout?.phone ?? null,
      checkoutDeviceId: input.checkoutDeviceId ?? null,
      buyerGstin: contact?.gstin ?? null,
      buyerBusinessName: contact?.businessName ?? null,
      customerNote: contact?.note ?? null,
      paymentMethod: input.paymentProvider.id,
      // The gateway runs on its test keys: no real money, kept out of reports and invoices.
      isTest: input.paymentProvider.mode === 'test',
      attribution: cartAttribution,
      visitorId: cartVisitorId,
      tracking: cartTracking,
      cartId: input.cartId,
      tags: risk ? tagsForRisk(tags, risk.risk, risk.settings) : tags,
      rtoRisk: risk?.risk ?? null,
      depositPaise: preorderLines.length > 0 ? depositPaise : null,
      balanceDuePaise: preorderLines.length > 0 ? balanceDuePaise : null,
      // Markets: what the shopper saw in their currency; null figures on a rupee order (a
      // rewrite in India clears an earlier abroad try's).
      marketId,
      presentmentCurrency: presentment?.presentmentCurrency ?? null,
      exchangeRate: presentment?.exchangeRate ?? null,
      presentmentSubtotalMinor: presentment?.presentmentSubtotalMinor ?? null,
      presentmentShippingMinor: presentment?.presentmentShippingMinor ?? null,
      presentmentDiscountMinor: presentment?.presentmentDiscountMinor ?? null,
      presentmentTaxMinor: presentment?.presentmentTaxMinor ?? null,
      presentmentTotalMinor: presentment?.presentmentTotalMinor ?? null,
    }
    // The same items again on the shopper's open draft: the row (id, #D number) is written over.
    // The cart's own order paid another way: the same row too.
    const rowId = draft?.reuse?.id ?? rewrite?.id
    const [o] = rowId
      ? await ctx.tx
          .update(order)
          .set(values)
          .where(eq(order.id, rowId))
          .returning({ id: order.id })
      : await ctx.tx.insert(order).values(values).returning({ id: order.id })
    if (!o) throw new Error('order insert returned nothing')
    // In the same transaction as the insert: if a later step throws, the
    // workflow's compensation (below) deletes the order and the whole
    // transaction rolls back, taking this row with it. A gateway checkout with money
    // to collect waits: recomputeOrderStatuses writes it when the money arrives.
    const waitsForMoney =
      totalPaise > 0 &&
      paysOnlineAtCheckout({
        cartId: input.cartId,
        importedFrom: null,
        paymentMethod: input.paymentProvider.id,
      })
    // A draft is announced when it converts (checkout-draft.ts), never while it waits.
    if (!waitsForMoney && !draft) {
      await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.placed', { orderId: o.id })
    }
    const lineIds = lines.map(() => newId())
    await ctx.tx.insert(orderLine).values(
      lines.map((l, i) => ({
        id: lineIds[i],
        storeId: ctx.storeId,
        orderId: o.id,
        variantId: l.variantId,
        title: l.title,
        variantTitle: l.variantTitle,
        quantity: l.quantity,
        unitPricePaise: l.unitPricePaise,
        presentmentUnitPriceMinor: presentment?.lineUnitMinor[i] ?? null,
        gstRatePercent: lineGstRate(l, s.gstRatePercent, storeTax),
        hsCode: l.giftCard ? null : l.hsCode,
        giftCard: l.giftCard,
        requiresShipping: l.requiresShipping,
        // A Quantity breaks free gift (a ₹0 line with its HSN) or add-on (0324).
        dealExtra: l.dealExtra ?? null,
        preorder: l.preorder.enabled && !l.giftCard,
        // Products › Pre-orders counts a campaign's orders and revenue from this (#141).
        preorderCampaignId:
          l.preorder.enabled && !l.giftCard ? (l.preorderCampaign?.id ?? null) : null,
        // What the unit cost the store as it sold: profit never reads today's cost.
        costAtSalePaise: l.giftCard ? null : l.costPaise,
        // A pre-order waits for stock not bought yet: today's cost is the old batch's, so it is
        // only an estimate until the purchase order that brings the stock is received or costed
        // (sale-cost-backfill.ts, past-order-costs.ts then give it that cost).
        costEstimated: l.preorder.enabled && !l.giftCard && l.costPaise !== null,
        preorderShipDate:
          l.preorder.enabled && !l.giftCard ? resolveShipDate(l.preorder, new Date()) : null,
        // The note the shopper agreed to, kept as it read at the sale for the email and order pages.
        preorderNote:
          l.preorder.enabled && !l.giftCard
            ? preorderNoteText({
                productNote: l.preorderNote,
                storeNote: storePreorderNote,
                shipDate: resolveShipDate(l.preorder, new Date()),
              })
            : null,
      })),
    )
    // A UPI / bank transfer draft: the shopper is told it is received and how to pay it.
    if (draft && input.paymentProvider.id === 'manual' && (!draft.reuse || rewrite)) {
      await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.transfer_requested', { orderId: o.id })
    }
    // Once per order: checking out again on the same draft does not repeat it.
    if (courierRequest && !(draft?.reuse || rewrite)) {
      await ctx.tx.insert(orderNote).values({
        storeId: ctx.storeId,
        orderId: o.id,
        body: courierRequestNote(courierRequest),
        author: 'system',
      })
    }
    if (draft?.reuse || rewrite) {
      await ctx.tx.insert(orderNote).values({
        storeId: ctx.storeId,
        orderId: o.id,
        body: !rewrite
          ? CHECKED_OUT_AGAIN_NOTE
          : rewrite.why
            ? PAID_AFTER_RETURN_NOTE(input.paymentProvider.label)
            : PAID_ANOTHER_WAY_NOTE(input.paymentProvider.label),
        author: 'system',
      })
    }
    // The parcels routing chose, where reserveStock holds their stock. A draft has none yet:
    // they are routed again when it converts (checkout-draft.ts).
    if (!draft) {
      const variantOf = (key: string) => lines[Number(key)]?.variantId
      const made = await createFulfillmentOrders(ctx, {
        orderId: o.id,
        plans: parcels.map((p, i) => ({
          locationId: p.locationId,
          status: p.status,
          needsTransfer: p.needsTransfer,
          money: billed.money[i],
          deliveryEstimate:
            parcelPromise(delivery, p, variantOf) ??
            input.deliveryEstimates?.[p.locationId] ??
            null,
          lines: p.lines.map((l) => ({
            orderLineId: lineIds[Number(l.key)] as string,
            quantity: l.quantity,
            fulfilledQuantity: 0,
          })),
        })),
        fallbackRegistrationId: origin.gstRegistrationId,
      })
      // A split cart's parcel routes learn their parcel's id, so booking matches it exactly.
      if (delivery?.parcels?.length || delivery?.lateQuote?.parcels?.length) {
        await saveParcelIds(
          ctx.tx,
          o.id,
          parcels.map((p, i) => ({
            id: made[i],
            locationId: p.locationId,
            status: p.status,
            variantIds: p.lines.flatMap((l) => variantOf(l.key) ?? []),
          })),
        )
      }
    }
    if (applied) {
      const email = (contact ? contact.email : input.checkout?.email.trim().toLowerCase()) || null
      // An unpaid checkout draft only notes its code: it counts once paid (convertCheckoutDraft),
      // so a failed payment never uses up the shopper's code.
      await recordDiscountUses(
        ctx,
        applied,
        {
          id: o.id,
          customerId,
          email,
          phone: contact?.phone ?? input.checkout?.phone ?? null,
          discountPaise,
        },
        { noteOnly: !!draft },
      )
    }
    return {
      orderId: o.id,
      orderNumber,
      totalPaise,
      pricing,
      balanceDuePaise,
      depositPaise,
      ...(draft && draftNumber !== null ? { draft: { ...draft, draftNumber } } : {}),
    }
  },
  async compensate({ ctx, orderId, discount: applied, draft, rewrite }) {
    if (!orderId) return
    if (applied) await releaseOrderDiscountUses(ctx, orderId)
    await deleteFulfillmentOrders(ctx.tx, orderId)
    await ctx.tx.delete(orderLine).where(eq(orderLine.orderId, orderId))
    // The shopper's open draft used again stays; the rolled-back transaction restores it.
    if (!draft?.reuse && !rewrite) await ctx.tx.delete(order).where(eq(order.id, orderId))
  },
}

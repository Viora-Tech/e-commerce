/**
 * The GA4 / Google Ads `purchase` event for the thank-you page (`GooglePurchase`). Item ids are
 * our variant ids: the same id the Google sales channel sends Merchant Center as `offerId`
 * (`packages/core/src/sales-channels/google-merchant.ts`), so Merchant Center and Ads can match
 * a sale to the listed product. Amounts are rupees (the shop currency), like the Meta Purchase.
 * Pure.
 */

export type GooglePurchaseOrder = {
  id: string
  number: number
  totalPaise: number
  lines: readonly { variantId: string | null; quantity: number; unitPricePaise: number }[]
}

export type GooglePurchaseParams = {
  transaction_id: string
  value: number
  currency: 'INR'
  items: { item_id: string; quantity: number; price: number }[]
}

const rupees = (paise: number) => Math.round(paise) / 100

/** Lines without a variant (a custom item) have no Merchant Center product, so they are left out. */
export function googlePurchaseParams(order: GooglePurchaseOrder): GooglePurchaseParams {
  return {
    transaction_id: String(order.number),
    value: rupees(order.totalPaise),
    currency: 'INR',
    items: order.lines.flatMap((l) =>
      l.variantId
        ? [{ item_id: l.variantId, quantity: l.quantity, price: rupees(l.unitPricePaise) }]
        : [],
    ),
  }
}

/** Remembers in this browser that the order's purchase was sent, so a reload sends nothing. */
export const googlePurchaseSentKey = (orderId: string) => `wc_gpurchase:${orderId}`

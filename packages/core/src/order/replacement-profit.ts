/** SOURCE OF TRUTH: combineReplacementProfit, CombinedProfit
 * WHAT:  One profit for an order and the order(s) that replaced it, with the lines that make it
 *        up and what is missing. Pure. Each order is worked out by PROFIT_FORMULA
 *        (order/profit.ts), so this is the sum of the same figures the Profit reports use: the old
 *        sale, less both items' costs, less what each order cost to send, plus the company's
 *        credit. The store credit the customer spent is never income: it is the old sale's money.
 *        One difference: an imported order with no parcel booked here shows no delivery or packing
 *        (the reports put a cautious estimate there); the card says they are missing instead.
 * WHERE: order/replacement.ts replacementView; the admin's Replacement card.
 */
import { computeOrderProfit, type ProfitInput } from './profit'

/** Something the figure leaves out because nothing is recorded, never guessed. */
export type ReplacementMissing =
  /** An item had no cost saved when it sold. */
  | 'item_cost'
  /** An imported order: no delivery, packing or payment fee is recorded for it. */
  | 'imported_costs'
  /** A parcel's box has no cost set. */
  | 'packing'
  /** The gateway reported no fee and no rate is set. */
  | 'fees'

export type CombinedOrderProfit = {
  id: string
  number: number
  imported: boolean
  /** Its sale without GST; on a replacement only the new money in it. */
  salesPaise: number
  /** Its total that was paid with the old order's money (GST included). */
  carriedOverPaise: number
  goodsPaise: number
  /** Delivery, packing, insurance, messages and any return to origin charge. */
  shippingPaise: number
  /** Payment fees, and what converting a foreign payment lost. */
  feesPaise: number
  /** The company's credit recorded on this replacement. */
  supplierCreditPaise: number
  missing: ReplacementMissing[]
  /** The items with no cost saved, by name (`item_cost` in `missing`). */
  noCostItems: string[]
  /** Its GST was not saved, so it is worked out from the GST rates. */
  gstEstimated: boolean
  /** Some of its costs are estimates until the real charge arrives. */
  estimated: boolean
}

export type CombinedProfit = {
  orders: CombinedOrderProfit[]
  supplierCreditPaise: number
  profitPaise: number
}

type FamilyInput = {
  id: string
  number: number
  imported: boolean
  noCostItems?: string[]
  input: ProfitInput
}

export function combineReplacementProfit(family: readonly FamilyInput[]): CombinedProfit {
  let profitPaise = 0
  let supplierCreditPaise = 0
  const orders = family.map(
    ({ id, number, imported, noCostItems = [], input }): CombinedOrderProfit => {
      // Sent from the old shop, so nothing was booked here: no guess for its parcel.
      const unrecorded = imported && input.parcels.every((p) => (p.liveShipments ?? 0) === 0)
      const p = computeOrderProfit(unrecorded ? { ...input, parcels: [] } : input)
      profitPaise += p.profitPaise
      supplierCreditPaise += p.supplierCreditPaise
      const missing: ReplacementMissing[] = []
      if (p.flags.costMissing) missing.push('item_cost')
      if (unrecorded) missing.push('imported_costs')
      if (!unrecorded && p.flags.packingMissing) missing.push('packing')
      if (!unrecorded && p.flags.feeMissing) missing.push('fees')
      return {
        id,
        number,
        imported,
        salesPaise: p.netSalesPaise,
        carriedOverPaise: p.carriedOverPaise,
        goodsPaise: p.goodsPaise,
        shippingPaise:
          p.courierPaise + p.packingPaise + p.insurancePaise + p.messagesPaise + p.rtoPaise,
        feesPaise: p.feesPaise + p.conversionPaise,
        supplierCreditPaise: p.supplierCreditPaise,
        missing,
        noCostItems: p.flags.costMissing ? noCostItems : [],
        gstEstimated: p.flags.gstEstimated,
        estimated: p.estimated,
      }
    },
  )
  return { orders, supplierCreditPaise, profitPaise }
}

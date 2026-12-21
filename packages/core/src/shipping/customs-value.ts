/** SOURCE OF TRUTH: customsValues — WHAT: what each line of a parcel going abroad is declared at for customs: the goods lines of its GST invoice, never delivery or the gateway fee / WHY: owner, 21 Dec 2026: the export value must be what the invoice says the goods sold for, not today's list price / WHERE: `createShipmentForOrder` puts it on the booking's lines (`customsPaise`); ShipGlobal, DHL Express and FedEx declare it */
import { address, order, orderLine, store } from '@commerce/db'
import { asc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import {
  atInvoiceRate,
  goodsInCurrency,
  pricedInCustomerCurrency,
} from '../order/customer-currency'
import { allocateReceived, foreignSettlement, goodsAfterReductions } from '../order/goods-value'
import { currencyMoney, parcelMoney, settlementPayments } from '../order/settlement'
import { splitByRate } from '../tax/gst'
import { type IssuedInvoice, invoiceGoods } from './invoice-number'

/** A line's customs fields, only those it has (domestic couriers never read them). */
export function customsFields(
  l: {
    lineHsCode: string | null
    variantHsCode: string | null
    countryOfOrigin: string | null
    sku: string | null
    variantWeightGrams: number | null
  },
  customsPaise: number | undefined,
) {
  const hsCode = (l.lineHsCode || l.variantHsCode)?.trim()
  const origin = l.countryOfOrigin?.trim()
  return {
    ...(hsCode ? { hsCode } : {}),
    ...(origin ? { countryOfOrigin: origin } : {}),
    ...(l.sku ? { sku: l.sku } : {}),
    ...(customsPaise !== undefined ? { customsPaise } : {}),
    ...(l.variantWeightGrams ? { unitWeightGrams: l.variantWeightGrams } : {}),
  }
}

type Goods = { quantity: number; paise: number }

/**
 * The declared total of each booked line, by order line id. From the parcel's issued GST invoice
 * when it covers every line, else worked out exactly as that invoice will be. Empty when the
 * goods come to nothing (a free replacement): customs wants a real value, so the booking keeps
 * the prices on the order.
 */
export async function customsValues(
  ctx: StoreContext,
  at: { orderId: string; parcelId: string | null; invoice: IssuedInvoice | null },
  booked: ReadonlyArray<{ id: string; quantity: number }>,
): Promise<Map<string, number>> {
  const covers = (goods: Map<string, Goods>) => booked.every((l) => goods.has(l.id))
  const printed = at.invoice ? invoiceGoods(at.invoice, at.parcelId) : new Map<string, Goods>()
  const goods = covers(printed) ? printed : await futureInvoiceGoods(ctx, at)
  const values = new Map<string, number>()
  let total = 0
  for (const l of booked) {
    const g = goods.get(l.id)
    if (!g || g.quantity <= 0) return new Map()
    const paise =
      g.quantity === l.quantity ? g.paise : Math.round((g.paise * l.quantity) / g.quantity)
    values.set(l.id, paise)
    total += paise
  }
  return total > 0 ? values : new Map()
}

/** The goods lines the parcel's GST invoice will have when it is issued. */
async function futureInvoiceGoods(
  ctx: StoreContext,
  at: { orderId: string; parcelId: string | null },
): Promise<Map<string, Goods>> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, at.orderId))
  if (!o) return new Map()
  const [s] = await ctx.tx
    .select({ rate: store.gstRatePercent })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const parcel = at.parcelId ? await parcelMoney(ctx.tx, at.orderId, at.parcelId) : null
  const money = parcel ?? o
  const rows = await ctx.tx
    .select({
      id: orderLine.id,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
      shownMinor: orderLine.presentmentUnitPriceMinor,
      rate: orderLine.gstRatePercent,
    })
    .from(orderLine)
    .where(eq(orderLine.orderId, at.orderId))
    .orderBy(asc(orderLine.id))
  const lines = rows.flatMap((l) => {
    const quantity = parcel ? (parcel.quantities.get(l.id) ?? 0) : l.quantity
    return quantity > 0 ? [{ ...l, quantity }] : []
  })
  const priced = lines.map((l) => ({
    grossPaise: l.quantity * l.unitPricePaise,
    ratePercent: Math.max(0, l.rate ?? s?.rate ?? 0),
  }))
  const feePaise = Math.max(0, money.paymentAdjustmentPaise)
  const payments = await settlementPayments(ctx.tx, at.orderId)
  const foreign = foreignSettlement(payments, money.totalPaise, o.totalPaise)
  let paise: number[]
  const receivedPaise = foreign?.targetPaise ?? money.totalPaise
  const inCurrency = foreign
    ? await currencyGoods(ctx, { order: o, all: rows, lines, payments, parcelId: at.parcelId })
    : null
  if (inCurrency) {
    paise = inCurrency.minor.map((minor) =>
      atInvoiceRate(minor, { totalPaise: receivedPaise, totalMinor: inCurrency.totalMinor }),
    )
  } else if (foreign) {
    paise = allocateReceived({
      goodsPaise: priced.map((l) => l.grossPaise),
      shippingPaise: money.shippingPaise,
      feePaise,
      receivedPaise,
    }).goodsPaise
  } else {
    const split = splitByRate({
      lines: priced,
      totalPaise: money.totalPaise,
      reductionPaise: money.discountPaise + Math.max(0, -money.paymentAdjustmentPaise),
    })
    paise = goodsAfterReductions({
      lines: priced,
      groups: split.rates.map((ratePercent, i) => ({
        ratePercent,
        amountPaise: split.amounts[i] ?? 0,
      })),
      principalRate: split.principalRate,
      chargesPaise: money.shippingPaise + feePaise,
    })
  }
  return new Map(lines.map((l, i) => [l.id, { quantity: l.quantity, paise: paise[i] ?? 0 }]))
}

/**
 * The product lines in the customer's currency, when the invoice will be made in it (an export
 * placed from 22 Dec 2026); null when it will be in rupees.
 */
async function currencyGoods(
  ctx: StoreContext,
  input: {
    order: typeof order.$inferSelect
    all: Parameters<typeof currencyMoney>[1]['lines']
    lines: readonly { id: string; quantity: number }[]
    payments: Awaited<ReturnType<typeof settlementPayments>>
    parcelId: string | null
  },
): Promise<{ minor: number[]; totalMinor: number } | null> {
  const { order: o, all, lines, payments, parcelId } = input
  if (!pricedInCustomerCurrency(o.placedAt) || !o.shippingAddressId) return null
  const [to] = await ctx.tx
    .select({ country: address.country })
    .from(address)
    .where(eq(address.id, o.shippingAddressId))
  if ((to?.country ?? 'IN').toUpperCase() === 'IN') return null
  const money = await currencyMoney(ctx.tx, { order: o, lines: all, payments, parcelId })
  const goods = money && goodsInCurrency(money, lines)
  if (!goods) return null
  return {
    minor: goods.map((l) => l.grossMinor - l.discountMinor),
    totalMinor: money.totalMinor,
  }
}

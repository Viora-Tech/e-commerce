import {
  convertToPaise,
  minorToText,
  type PurchaseCurrency,
  type PurchaseLineKind,
  type PurchaseOrderInput,
  parseAmountMinor,
  parseFxRate,
} from '@commerce/core/inventory'
import type { api } from '@/lib/api-client'

export type LoadedPurchaseOrder = NonNullable<Awaited<ReturnType<typeof api.purchaseOrders.get>>>

export type PoLine = {
  variantId: string
  /** For the "open product" link; null when the product is gone. */
  productId: string | null
  productTitle: string
  variantTitle: string
  sku: string | null
  imageUrl: string | null
  quantity: string
  /** Price per unit as typed, in the order's currency; converted to minor units on save. */
  unitPrice: string
  hsnCode: string
  received: number
  rejected: number
  /** Normal, a free sample, or a replacement. */
  kind: PurchaseLineKind
  /**
   * A replacement only: was the original paid for? Yes keeps the typed price; no saves it at
   * price 0, free like a sample. Loaded from the price (a replacement at 0 was not paid for).
   */
  paidOriginal: boolean
  /** The price typed before the line became free, put back if it turns paid again. */
  heldPrice?: string
}

/** The editable shape of a purchase order: money and counts stay strings while typed. */
export type PoForm = {
  /** The merchant's own name for the order, or empty. */
  name: string
  supplierId: string | null
  supplierName: string
  supplierEmail: string
  supplierPhone: string
  locationId: string
  /** yyyy-mm-dd for the date input, or empty. */
  expectedAt: string
  currency: PurchaseCurrency
  /** Rupees for one unit of the currency, as typed. */
  fxRate: string
  note: string
  lines: PoLine[]
}

export function toCount(text: string): number {
  const n = Number.parseInt(text, 10)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** "83.250000" from the database as "83.25" for the input. */
export function rateText(rate: string): string {
  return rate.includes('.') ? rate.replace(/0+$/, '').replace(/\.$/, '') : rate
}

export function emptyPoForm(locationId: string): PoForm {
  return {
    name: '',
    supplierId: null,
    supplierName: '',
    supplierEmail: '',
    supplierPhone: '',
    locationId,
    expectedAt: '',
    currency: 'INR',
    fxRate: '1',
    note: '',
    lines: [],
  }
}

export function fromPurchaseOrder(po: LoadedPurchaseOrder): PoForm {
  const currency = po.currency as PurchaseCurrency
  return {
    name: po.name ?? '',
    supplierId: po.supplierId,
    supplierName: po.supplierName,
    supplierEmail: po.supplierEmail ?? '',
    supplierPhone: po.supplierPhone ?? '',
    locationId: po.locationId,
    expectedAt: po.expectedAt ? new Date(po.expectedAt).toISOString().slice(0, 10) : '',
    currency,
    fxRate: rateText(po.fxRate),
    note: po.note ?? '',
    lines: po.lines.map((l) => ({
      variantId: l.variantId,
      productId: l.productId,
      productTitle: l.productTitle,
      variantTitle: l.variantTitle,
      sku: l.sku,
      imageUrl: l.imageUrl,
      quantity: String(l.quantity),
      unitPrice: minorToText(l.unitPriceMinor, currency),
      hsnCode: l.hsnCode ?? '',
      received: l.received,
      rejected: l.rejected,
      kind: l.kind,
      paidOriginal: l.kind !== 'replacement' || l.unitPriceMinor > 0,
    })),
  }
}

/** A free sample, or a replacement whose original was not paid for: priced 0, no charges. */
export function isFreePoLine(line: Pick<PoLine, 'kind' | 'paidOriginal'>): boolean {
  return line.kind === 'sample' || (line.kind === 'replacement' && !line.paidOriginal)
}

/** The price a line is saved at, in minor units: 0 for a free line. */
export function linePriceMinor(line: PoLine, currency: PurchaseCurrency): number {
  return isFreePoLine(line) ? 0 : (parseAmountMinor(line.unitPrice, currency) ?? 0)
}

/**
 * The line after a change of kind or of the replacement answer. Turning free clears the price
 * to 0 (held, so turning paid again puts it back).
 */
export function withKind(
  line: PoLine,
  next: Partial<Pick<PoLine, 'kind' | 'paidOriginal'>>,
): PoLine {
  const after = { ...line, ...next }
  const wasFree = isFreePoLine(line)
  const nowFree = isFreePoLine(after)
  if (nowFree && !wasFree) return { ...after, heldPrice: line.unitPrice, unitPrice: '0' }
  if (!nowFree && wasFree)
    return { ...after, unitPrice: line.heldPrice ?? '', heldPrice: undefined }
  return after
}

/** The rate the form's money converts at; 1 for INR, null while the typed rate is not valid. */
export function formRate(form: Pick<PoForm, 'currency' | 'fxRate'>): string | null {
  if (form.currency === 'INR') return '1'
  return parseFxRate(form.fxRate) === null ? null : form.fxRate.trim()
}

/** Lines in the shape `purchaseOrderTotals` takes, goods already in paise. */
export function lineNumbers(form: PoForm) {
  const rate = formRate(form)
  return form.lines.map((l) => {
    const quantity = toCount(l.quantity)
    const unitPriceMinor = linePriceMinor(l, form.currency)
    return {
      variantId: l.variantId,
      quantity,
      unitPriceMinor,
      received: l.received,
      rejected: l.rejected,
      goodsPaise: rate ? convertToPaise(quantity * unitPriceMinor, form.currency, rate) : 0,
    }
  })
}

/** Why the form cannot be saved yet, or null. Prices must fit the currency's decimals. */
export function formProblem(form: PoForm): 'rate' | 'price' | null {
  if (formRate(form) === null) return 'rate'
  const bad = form.lines.some(
    (l) =>
      !isFreePoLine(l) &&
      l.unitPrice.trim() !== '' &&
      parseAmountMinor(l.unitPrice, form.currency) === null,
  )
  return bad ? 'price' : null
}

export function toInput(
  form: PoForm,
  id: string | undefined,
  markOrdered = false,
): PurchaseOrderInput {
  return {
    id,
    markOrdered,
    supplierId: form.supplierId,
    supplierName: form.supplierName.trim(),
    name: form.name.trim() || undefined,
    supplierEmail: form.supplierEmail.trim(),
    supplierPhone: form.supplierPhone.trim() || undefined,
    locationId: form.locationId,
    expectedAt: form.expectedAt ? new Date(form.expectedAt) : null,
    currency: form.currency,
    fxRate: formRate(form) ?? '1',
    note: form.note.trim() || undefined,
    lines: form.lines
      .map((l) => ({
        variantId: l.variantId,
        quantity: toCount(l.quantity),
        unitPriceMinor: linePriceMinor(l, form.currency),
        hsnCode: l.hsnCode.trim(),
        kind: l.kind,
      }))
      .filter((l) => l.quantity > 0),
  }
}

/** What the Select products dialog hands back, cut down to what a purchase order line needs. */
export type PickedForPo = {
  product: {
    id: string
    title: string
    imageUrl: string | null
    variants: { id: string; title: string; sku: string | null; costPaise: number | null }[]
  }
  variantIds: string[]
}[]

/**
 * The order's lines plus every variant ticked in Select products, in the dialog's order. A
 * variant already on the order is skipped rather than doubled. A new line starts at quantity
 * 1 and, when buying in rupees, at the variant's current cost; other currencies start blank.
 */
export function addPickedLines(
  lines: PoLine[],
  picked: PickedForPo,
  currency: PurchaseCurrency,
): PoLine[] {
  const have = new Set(lines.map((l) => l.variantId))
  const added: PoLine[] = []
  for (const { product, variantIds } of picked) {
    for (const v of product.variants) {
      if (!variantIds.includes(v.id) || have.has(v.id)) continue
      have.add(v.id)
      added.push({
        variantId: v.id,
        productId: product.id,
        productTitle: product.title,
        variantTitle: v.title,
        sku: v.sku,
        imageUrl: product.imageUrl,
        quantity: '1',
        unitPrice: currency === 'INR' && v.costPaise ? minorToText(v.costPaise, 'INR') : '',
        hsnCode: '',
        received: 0,
        rejected: 0,
        kind: 'normal',
        paidOriginal: true,
      })
    }
  }
  return [...lines, ...added]
}

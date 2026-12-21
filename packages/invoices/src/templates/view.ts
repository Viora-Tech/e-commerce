import { COMPOSITION_NOTE } from '@commerce/core/tax-settings'
import { formatInZone } from '@commerce/dates'
import type { PrintableDocument } from '../challan'
import { printedDocument, rupeeNote } from '../customer-currency'
import {
  formatAmount,
  formatCurrency,
  formatCurrencyAmount,
  formatRate,
  formatRupees,
} from '../money'
import {
  type DocumentConfig,
  type DocumentFields,
  documentConfig,
  type InvoiceSettings,
  type LabelKey,
} from '../settings'
import { customerPaidText } from '../settled-base'

const TITLES: Record<PrintableDocument['kind'], string> = {
  tax_invoice: 'Tax Invoice',
  credit_note: 'Credit Note',
  packing_slip: 'Packing Slip',
  order_confirmation: 'Order Confirmation',
  receipt_voucher: 'Receipt Voucher',
  refund_voucher: 'Refund Voucher',
  delivery_challan: 'Delivery Challan',
}

/** The line an invoice for an order paid in another currency adds (owner, 11 Dec 2026). */
const CUSTOMER_PAID_LABEL = 'Customer paid'

const NUMBER_LABELS: Partial<Record<PrintableDocument['kind'], string>> = {
  tax_invoice: 'Invoice no.',
  credit_note: 'Credit note no.',
  receipt_voucher: 'Voucher no.',
  refund_voucher: 'Voucher no.',
  delivery_challan: 'Challan no.',
}

const DEFAULT_LABELS: Record<LabelKey, string> = {
  title: '',
  billTo: 'Bill to',
  shipTo: 'Ship to',
  item: 'Item',
  quantity: 'Qty',
  price: 'Price',
  amount: 'Amount',
  total: 'Total',
  terms: 'Terms',
  notes: 'Notes',
  signature: 'Authorised signatory',
}

export type TemplateAssets = {
  /** Data URI or URL of the logo; null prints the name alone. */
  logo: string | null
  signature: string | null
}

export type TemplateProps = {
  doc: PrintableDocument
  settings: InvoiceSettings
  assets: TemplateAssets
  /** The mark of one challan copy (rule 55(2)), printed where an endorsement goes. */
  copyMark?: string | undefined
}

/** Everything a template decides from the document and settings, computed once. */
export type TemplateView = {
  /**
   * The document to print: its amounts are in the currency it is made in (`printedDocument`), so
   * templates read these, and format them only with `money` and `amount`.
   */
  doc: PrintableDocument
  /** An amount with its sign: "₹1,234.00", "£122.99". */
  money: (minor: number) => string
  /** An amount alone, for table cells. */
  amount: (minor: number) => string
  /** `money` for a narrow column: without the sign where that is longer than one ("AED", "HK$"). */
  cell: (minor: number) => string
  /** The rupee total and rate, on an invoice made in another currency; null in rupees. */
  rupeeNote: string | null
  title: string
  label: (key: LabelKey) => string
  fields: DocumentFields
  /** Packing slips can leave prices off. */
  prices: boolean
  /** The price per unit beside the amount: not on a challan, which declares one value. */
  unitPrices: boolean
  /** Slips and confirmations are not tax documents; they skip the GST blocks. */
  taxDocument: boolean
  /** Carries the seller's signature: tax documents, and a delivery challan (rule 55(1)(ix)). */
  signed: boolean
  /** Over the seller's block, where a template labels it; null keeps the template's own word. */
  sellerLabel: string | null
  reasonLabel: string
  accent: string
  /** Order or document number as a Code 128 value; null hides the barcode. */
  barcode: string | null
  /** Human text of a line's tax: "18%" or "9% + 9%". */
  rateText: (ratePercent: number) => string
  lines: PrintableDocument['lines']
  config: DocumentConfig
  /** Printed under the heading: invoice number, dates, order. */
  meta: { label: string; value: string }[]
  /** Rule 46 export endorsement, or the composition note, printed under the title. */
  endorsement: string | null
}

const date = (iso: string) => formatInZone(iso, { day: '2-digit', month: 'short', year: 'numeric' })

export function templateView({ doc: stored, settings, copyMark }: TemplateProps): TemplateView {
  const { doc, currency } = printedDocument(stored)
  const rupees = currency === 'INR'
  const config = documentConfig(settings, doc.kind)
  const labels = config.labels
  const label = (key: LabelKey) => {
    const text = labels[key] || DEFAULT_LABELS[key]
    return key === 'total' && !rupees ? `${text} (${currency})` : text
  }
  const taxDocument = doc.kind === 'tax_invoice' || doc.kind === 'credit_note'
  const challan = doc.kind === 'delivery_challan'
  const prices = doc.kind !== 'packing_slip' || settings.packingSlipPrices
  const barcodeText =
    settings.barcodeValue === 'document' && doc.number
      ? doc.number
      : doc.order.name.replace('#', '')
  const meta = [
    ...(doc.number
      ? [
          {
            label: NUMBER_LABELS[doc.kind] ?? 'No.',
            value: doc.number,
          },
        ]
      : []),
    { label: doc.number ? 'Date' : 'Issued', value: date(doc.issuedAt) },
    { label: 'Order', value: `${doc.order.name}, ${date(doc.order.placedAt)}` },
    ...(doc.original
      ? [
          {
            label: doc.kind === 'refund_voucher' ? 'Against receipt voucher' : 'Against invoice',
            value: `${doc.original.number}, ${date(doc.original.issuedAt)}`,
          },
        ]
      : []),
    // A challan has one only when the goods leave the state (`buildChallan`).
    ...((taxDocument || challan) && doc.placeOfSupply
      ? [
          {
            label: 'Place of supply',
            value: `${doc.placeOfSupply.name} (${doc.placeOfSupply.gstCode})`,
          },
        ]
      : []),
    ...(taxDocument ? [{ label: 'Reverse charge', value: 'No' }] : []),
    ...exportRows(doc, rupees),
    // An order paid in another currency: what the customer paid ("Customer paid £122.99").
    // An invoice made in that currency says it as its total.
    ...(doc.customerPaid && rupees && doc.kind === 'tax_invoice'
      ? [{ label: CUSTOMER_PAID_LABEL, value: customerPaidText(doc.customerPaid) }]
      : []),
    ...(config.fields.paymentMethod && doc.order.paymentMethod
      ? [{ label: 'Payment', value: doc.order.paymentMethod }]
      : []),
  ]
  return {
    doc,
    money: rupees ? formatRupees : (minor) => formatCurrency(minor, currency),
    amount: rupees ? formatAmount : (minor) => formatCurrencyAmount(minor, currency),
    cell: (minor) => {
      const text = formatCurrency(minor, currency)
      if (rupees) return formatRupees(minor)
      return /^-?[^\d]\d/.test(text) ? text : formatCurrencyAmount(minor, currency)
    },
    rupeeNote: rupeeNote(stored),
    // Rule 49: a composition dealer issues a bill of supply, not a tax invoice.
    title:
      labels.title ||
      (doc.composition && doc.kind === 'tax_invoice' ? 'Bill of Supply' : TITLES[doc.kind]),
    label,
    fields: config.fields,
    prices,
    unitPrices: prices && !challan,
    taxDocument,
    signed: config.fields.signature && (taxDocument || challan),
    sellerLabel: challan ? 'Consigner' : null,
    reasonLabel: challan ? 'Reason for movement' : 'Reason',
    accent: settings.accentColor,
    barcode: config.fields.barcode && /^[\x20-\x7e]+$/.test(barcodeText) ? barcodeText : null,
    rateText: (r) =>
      doc.interState ? formatRate(r) : `${formatRate(r / 2)} + ${formatRate(r / 2)}`,
    lines: doc.kind === 'packing_slip' ? doc.lines.filter((l) => !l.charge) : doc.lines,
    config,
    meta,
    endorsement:
      copyMark ?? doc.exportSupply?.endorsement ?? (doc.composition ? COMPOSITION_NOTE : null),
  }
}

/** Destination, LUT, shipping bill and foreign-currency rows for export documents. */
function exportRows(doc: PrintableDocument, rupees: boolean): { label: string; value: string }[] {
  const x = doc.exportSupply
  if (!x) return []
  const rows = [{ label: 'Destination', value: x.countryName }]
  if (x.mode === 'lut' && x.lutNumber) rows.push({ label: 'LUT', value: x.lutNumber })
  if (x.shippingBillNumber) {
    rows.push({
      label: 'Shipping bill',
      value: [
        x.shippingBillNumber,
        x.shippingBillDate ? date(x.shippingBillDate) : null,
        x.portCode,
      ]
        .filter(Boolean)
        .join(', '),
    })
  }
  // Made in the customer's currency, the document has its own rate line under the total.
  if (rupees && x.currency && x.exchangeRate) {
    const foreign = (doc.totals.totalPaise / 100 / x.exchangeRate).toFixed(2)
    rows.push({ label: 'Currency', value: `${x.currency} ${foreign} at ${x.exchangeRate} INR` })
  }
  return rows
}

/** All printable text, so the font stack can add CJK only when it is needed. */
export function documentText(doc: PrintableDocument, settings: InvoiceSettings): string {
  const party = (p: PrintableDocument['buyer'] | null) =>
    p ? [p.name, ...p.address].join(' ') : ''
  return [
    party(doc.seller),
    party(doc.buyer),
    party(doc.shipTo),
    ...doc.lines.map((l) => l.description),
    doc.reason ?? '',
    settings.terms,
    settings.notes,
    settings.footer,
    settings.signatoryName,
    ...Object.values(documentConfig(settings, doc.kind).labels),
  ].join(' ')
}

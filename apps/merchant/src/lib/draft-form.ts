/** SOURCE OF TRUTH: a draft order as the New order page holds it
 * WHAT:  The items, customer, address, discount and delivery of a draft, what is sent to save it,
 *        and its bill.
 * WHY:   The web admin edits the same drafts (apps/admin draft-form-state.ts), so what the app
 *        does not show (terms, GST billing, store credit, a line's own price) must survive a save.
 * WHERE: hooks/use-draft-form.ts. The bill follows core's `draftMoney`; what is charged is always
 *        the saved draft's own total, read back from the server on Take payment.
 */
import {
  addressFrom,
  addressInput,
  type DraftAddress,
  isAbroad,
  missingParts,
} from './draft-address'
import { type Delivery, type DeliveryCharge, reprice } from './draft-delivery'
import type { CodeCheck, DraftDetail, DraftInput } from './draft-types'
import type { CustomerDetail } from './people-types'
import { itemName } from './product-words'

type LineInput = NonNullable<DraftInput['lines']>[number]

export type DraftItem = {
  /** The variant's id; a made-up one for an item typed in on the web. */
  key: string
  name: string
  imageUrl: string | null
  pricePaise: number
  /** Units that can be sold now; null while unknown. */
  stock: number | null
  giftCard: boolean
  quantity: number
  /** An item typed in on the web, kept as it was. */
  custom: LineInput['custom'] | null
}

export type DraftCustomer = {
  id: string | null
  name: string
  email: string
  phone: string
  orders: number | null
  spentPaise: number | null
}

export type DraftDiscount =
  | { kind: 'none' }
  | { kind: 'amount'; paise: number; label: string }
  | { kind: 'code'; code: string }

type Billing = NonNullable<DraftInput['billing']>

export type DraftForm = {
  items: DraftItem[]
  customer: DraftCustomer | null
  address: DraftAddress | null
  /** `keep`: as the saved draft has it. null: the same as shipping. */
  billing: Billing | 'keep' | null
  discount: DraftDiscount
  delivery: Delivery
  /** Set on the web; sent back as they were, since a save replaces them. */
  terms: Pick<DraftInput, 'paymentMethod' | 'paymentTerms' | 'paymentDueDate'>
  /** Store credit belongs to the customer it was put on for: another customer takes it off. */
  dropStoreCredit: boolean
}

export const EMPTY_FORM: DraftForm = {
  items: [],
  customer: null,
  address: null,
  billing: null,
  discount: { kind: 'none' },
  delivery: { kind: 'auto' },
  terms: {},
  dropStoreCredit: false,
}

export const QUANTITY_MAX = 999

/** One more of an item, or the item itself as the first one. */
export function addItem(items: DraftItem[], item: DraftItem): DraftItem[] {
  const has = items.some((i) => i.key === item.key)
  if (!has) return [...items, item]
  return items.map((i) =>
    i.key === item.key ? { ...i, quantity: Math.min(QUANTITY_MAX, i.quantity + 1) } : i,
  )
}

/** A new count; 0 takes the item off. */
export const setQuantity = (items: DraftItem[], key: string, quantity: number): DraftItem[] =>
  quantity < 1
    ? items.filter((i) => i.key !== key)
    : items.map((i) => (i.key === key ? { ...i, quantity: Math.min(QUANTITY_MAX, quantity) } : i))

export const ships = (items: DraftItem[]) => items.some((i) => !i.giftCard)

export const itemCount = (items: { quantity: number }[]) =>
  items.reduce((sum, i) => sum + i.quantity, 0)

export const lineInputs = (items: DraftItem[]): LineInput[] =>
  items.map((i) => ({
    ...(i.custom ? { custom: i.custom } : { variantId: i.key }),
    quantity: i.quantity,
    unitPricePaise: i.pricePaise,
  }))

/** The state a code is checked against; an address abroad has none, as on the server. */
export const codeState = (f: DraftForm): string | null =>
  f.address && !isAbroad(f.address) ? f.address.stateCode || null : null

/** What saving sends. An address is left out until it is whole; the server then keeps its own. */
export function draftInput(f: DraftForm, delivery: DeliveryCharge): DraftInput {
  const whole = f.address && (isAbroad(f.address) || missingParts(f.address).length === 0)
  const amount = f.discount.kind === 'amount' ? f.discount : null
  return {
    customerId: f.customer?.id ?? null,
    customerName: f.customer?.name || null,
    email: f.customer?.email || null,
    phone: f.customer?.phone || null,
    ...(f.address && whole ? { shipping: addressInput(f.address) } : {}),
    ...(f.billing === 'keep'
      ? {}
      : f.billing
        ? { billingSameAsShipping: false, billing: f.billing }
        : { billingSameAsShipping: true }),
    lines: lineInputs(f.items),
    discountPaise: amount?.paise ?? 0,
    discountLabel: amount?.label || null,
    discountCode: f.discount.kind === 'code' ? f.discount.code : null,
    shippingPaise: delivery.paise,
    ...(delivery.rate === undefined ? {} : { shippingRate: delivery.rate }),
    ...f.terms,
    ...(f.dropStoreCredit ? { storeCreditPaise: 0 } : {}),
  }
}

export type DraftBill = {
  itemsPaise: number
  discountPaise: number
  deliveryPaise: number
  totalPaise: number
}

/** The bill as the server will save it; a code counts only once the server has said yes to it. */
export function draftBill(
  f: DraftForm,
  delivery: DeliveryCharge,
  check: CodeCheck | null,
): DraftBill {
  const itemsPaise = f.items.reduce((sum, i) => sum + i.quantity * i.pricePaise, 0)
  const code = f.discount.kind === 'code' && check?.ok ? check : null
  const discountPaise = Math.min(
    itemsPaise,
    f.discount.kind === 'amount' ? f.discount.paise : (code?.amountPaise ?? 0),
  )
  const deliveryPaise = code ? code.shippingPaise : delivery.paise
  return {
    itemsPaise,
    discountPaise,
    deliveryPaise,
    totalPaise: itemsPaise - discountPaise + deliveryPaise,
  }
}

/** What has to be done first, in the order of the page; null when payment can be taken. */
export type DraftStep = 'items' | 'customer' | 'address' | 'delivery' | 'wait' | 'code'

export function nextStep(
  f: DraftForm,
  delivery: DeliveryCharge,
  check: CodeCheck | null,
): DraftStep | null {
  if (f.items.length === 0) return 'items'
  if (!f.customer) return 'customer'
  if (ships(f.items)) {
    if (!f.address) return 'address'
    if (!isAbroad(f.address) && missingParts(f.address).length > 0) return 'address'
  }
  if (delivery.state === 'loading') return 'wait'
  if (delivery.state === 'ask' || delivery.state === 'failed') return 'delivery'
  if (f.discount.kind === 'code') {
    if (!check) return 'wait'
    if (!check.ok) return 'code'
  }
  return null
}

/** A saved draft as the page holds it. */
export function formFromDraft(d: DraftDetail): DraftForm {
  const name = d.customer?.name ?? d.shippingAddress?.name ?? ''
  const phone = d.phone ?? ''
  const saved = d.shipping
  const untouched = !saved?.rateId && d.shippingPaise === 0 && !d.shippingAddress
  return {
    items: d.lines.map((l, i) => ({
      key: l.custom ? `custom:${i}` : l.variantId,
      name: l.custom ? (l.title ?? '') : itemName(l.title ?? '', l.variantTitle ?? ''),
      imageUrl: null,
      pricePaise: l.unitPricePaise,
      stock: null,
      giftCard: l.giftCard,
      quantity: l.quantity,
      custom: l.custom
        ? { title: l.title ?? '', taxable: l.gstRatePercent !== 0, hsCode: l.hsCode || null }
        : null,
    })),
    customer:
      d.customerId || d.email || d.phone
        ? {
            id: d.customerId,
            name,
            email: d.email ?? '',
            phone,
            orders: null,
            spentPaise: null,
          }
        : null,
    address: d.shippingAddress ? addressFrom(d.shippingAddress, { name, phone }) : null,
    billing: 'keep',
    discount: d.discountCode
      ? { kind: 'code', code: d.discountCode }
      : d.discountPaise > 0
        ? { kind: 'amount', paise: d.discountPaise, label: d.discountLabel ?? '' }
        : { kind: 'none' },
    delivery: untouched
      ? { kind: 'auto' }
      : {
          kind: 'saved',
          paise: d.shippingPaise,
          rateId: saved?.rateId || null,
          name: saved?.rateId ? saved.rateName : null,
        },
    terms: {
      paymentMethod: d.paymentMethod,
      paymentTerms: (d.paymentTerms ?? null) as DraftInput['paymentTerms'],
      paymentDueDate:
        d.paymentTerms === 'fixed' && d.paymentDueAt
          ? new Date(d.paymentDueAt).toISOString().slice(0, 10)
          : null,
    },
    dropStoreCredit: false,
  }
}

type Book = Pick<
  CustomerDetail,
  'id' | 'name' | 'email' | 'phone' | 'phoneSuggestion' | 'addresses' | 'defaultAddress'
> & { totals?: Pick<CustomerDetail['totals'], 'orderCount' | 'spentPaise'> }

/**
 * A picked customer with the address and GST billing from their book, as the web does it. Their
 * last order's address stands in when they never saved one.
 */
export function fromCustomer(
  c: Book,
): Pick<DraftForm, 'customer' | 'address' | 'billing' | 'dropStoreCredit'> {
  const ship = c.addresses.find((a) => a.isDefault) ?? c.addresses[0] ?? null
  const bill = c.addresses.find((a) => a.isDefaultBilling) ?? ship
  const last = ship ?? (c.defaultAddress?.line1 ? c.defaultAddress : null)
  const hint = c.phoneSuggestion?.takenBy ? null : c.phoneSuggestion?.phone
  const contact = { name: c.name ?? '', phone: c.phone || hint || last?.phone || '' }
  const address = last ? addressFrom(last, contact) : null
  const billTo = bill ? addressFrom(bill, contact) : null
  const apart = bill && (bill.id !== ship?.id || bill.gstin || bill.businessName)
  return {
    customer: {
      id: c.id,
      ...contact,
      email: c.email ?? '',
      orders: c.totals?.orderCount ?? null,
      spentPaise: c.totals?.spentPaise ?? null,
    },
    address,
    billing:
      apart && billTo && missingParts(billTo).length === 0
        ? {
            ...addressInput(billTo),
            businessName: bill.businessName || null,
            gstin: bill.gstin || null,
          }
        : null,
    dropStoreCredit: true,
  }
}

/**
 * The contact typed for this order. For the same customer only that changes; for somebody else the
 * address, GST billing and store credit of the one before must not stay behind.
 */
export const withContact = (f: DraftForm, customer: DraftCustomer): DraftForm =>
  f.customer && f.customer.id === customer.id
    ? { ...f, customer }
    : {
        ...f,
        customer,
        address: null,
        billing: null,
        dropStoreCredit: true,
        delivery: reprice(f.delivery),
      }

/** True when a draft in the store is the one just sent: the same buyer, items and prices. */
export function sameDraft(d: DraftDetail, input: DraftInput): boolean {
  const key = (l: { id: string; quantity: number; price: number | undefined }) =>
    `${l.id}:${l.quantity}:${l.price}`
  const mine = (input.lines ?? []).map((l) =>
    key({
      id: l.variantId ?? l.custom?.title ?? '',
      quantity: l.quantity,
      price: l.unitPricePaise,
    }),
  )
  const theirs = d.lines.map((l) =>
    key({
      id: l.custom ? (l.title ?? '') : l.variantId,
      quantity: l.quantity,
      price: l.unitPricePaise,
    }),
  )
  return (
    (d.customerId ?? null) === (input.customerId ?? null) &&
    (d.email ?? '') === (input.email ?? '') &&
    (d.phone ?? '') === (input.phone ?? '') &&
    mine.sort().join('|') === theirs.sort().join('|')
  )
}

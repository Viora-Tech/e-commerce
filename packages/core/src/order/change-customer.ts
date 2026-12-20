/** SOURCE OF TRUTH: moving an order to another customer — WHAT: `moveOrderToCustomer` (order page › Customer › "Change customer", and the contact edit's "also move this order to them") re-points one order, and the rows that count it per customer (discount uses, waiting loyalty points, affiliate commission), at another existing customer, with a timeline line on the order and on both customers / WHY: an order whose email staff corrected stays on the old record, so the shopper's account shows nothing; moving it is the fix that never merges two people by itself */
import {
  customer,
  customerAddress,
  customerNote,
  discountUsage,
  order,
  orderNote,
  storeCreditEntry,
} from '@commerce/db'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { recordCustomerChange } from '../customers/changes'
import { decryptCustomerPhone } from '../customers/phone-crypto'
import { moveOrderPoints } from '../loyalty/move-entries'
import { updateOrderContact } from './contact'
import { shippingAddressSettled } from './edit-rules'

/** What "Change customer" took from the new customer onto the order. */
export type CopiedContact = 'email' | 'phone' | 'address'

export type MoveOrderResult =
  | {
      ok: true
      fromCustomerId: string | null
      toCustomerId: string
      changed: boolean
      /** Empty unless `copyContact` was asked for and the customer had something to copy. */
      copied: CopiedContact[]
    }
  | {
      ok: false
      /**
       * `order_not_found`; `customer_not_found` (missing, erased or merged away);
       * `store_credit`: the order was paid with (or refunded to) the current customer's store
       * credit, which belongs to that balance; merge the two customers instead.
       */
      reason: 'order_not_found' | 'customer_not_found' | 'store_credit'
    }

const labelOf = (c: { name: string | null; email: string | null } | undefined) =>
  c?.name?.trim() || c?.email || 'a guest'

const COPIED_WORDS: Record<CopiedContact, string> = {
  email: 'email',
  phone: 'phone',
  address: 'shipping address',
}

/** "email, phone and shipping address" */
const copiedText = (copied: CopiedContact[]) => {
  const words = copied.map((c) => COPIED_WORDS[c])
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
    : (words[0] ?? '')
}

/**
 * Re-point `orderId` at `customerId`, in the caller's transaction. By default the order keeps
 * its own email, phone and addresses (they are what the shopper typed); only who it belongs to
 * changes, so it shows in that customer's account and counts towards their totals. With
 * `copyContact` the order also takes the new customer's email, phone and default shipping
 * address (through `updateOrderContact`, which validates and logs them); once anything is packed
 * the address stays as shipped. An order already on that customer changes nothing. Drafts move
 * too (a draft is for someone) but keep their contact.
 */
export async function moveOrderToCustomer(
  ctx: StoreContext,
  input: {
    orderId: string
    customerId: string
    author: string
    /**
     * Also use the new customer's contact on the order. `secret` reads their encrypted phone;
     * `lockTax` is the imported-order flag `updateOrderContact` takes.
     */
    copyContact?: { secret: string; lockTax: boolean } | undefined
  },
): Promise<MoveOrderResult> {
  const [o] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      customerId: order.customerId,
      status: order.status,
      fulfillmentStatus: order.fulfillmentStatus,
      email: order.email,
      phone: order.phone,
    })
    .from(order)
    .where(eq(order.id, input.orderId))
    .for('update')
  if (!o) return { ok: false, reason: 'order_not_found' }
  const [to] = await ctx.tx
    .select({ id: customer.id, name: customer.name, email: customer.email, phone: customer.phone })
    .from(customer)
    .where(
      and(
        eq(customer.id, input.customerId),
        isNull(customer.anonymisedAt),
        isNull(customer.mergedIntoId),
      ),
    )
  if (!to) return { ok: false, reason: 'customer_not_found' }
  if (o.customerId === to.id) {
    return {
      ok: true,
      fromCustomerId: o.customerId,
      toCustomerId: to.id,
      changed: false,
      copied: [],
    }
  }
  // Money on a balance stays with that balance: moving the order would leave a refund to store
  // credit landing on someone else.
  const [credit] = o.customerId
    ? await ctx.tx
        .select({ id: storeCreditEntry.id })
        .from(storeCreditEntry)
        .where(
          and(eq(storeCreditEntry.orderId, o.id), eq(storeCreditEntry.customerId, o.customerId)),
        )
        .limit(1)
    : []
  if (credit) return { ok: false, reason: 'store_credit' }

  const [from] = o.customerId
    ? await ctx.tx
        .select({ name: customer.name, email: customer.email })
        .from(customer)
        .where(eq(customer.id, o.customerId))
    : []
  await ctx.tx.update(order).set({ customerId: to.id }).where(eq(order.id, o.id))
  await ctx.tx
    .update(discountUsage)
    .set({ customerId: to.id })
    .where(eq(discountUsage.orderId, o.id))
  if (o.customerId) await moveOrderPoints(ctx, o.id, o.customerId, to.id)
  // Affiliates app table, by name (core does not depend on the plugin; core migrations make it).
  await ctx.tx.execute(
    sql`update affiliate_commission set customer_id = ${to.id} where store_id = ${ctx.storeId} and order_id = ${o.id}`,
  )

  const copied =
    input.copyContact && o.status !== 'draft'
      ? await copyCustomerContact(ctx, o, to, input.author, input.copyContact)
      : []

  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: o.id,
    body: `Customer changed from ${labelOf(from)} to ${labelOf(to)}${
      copied.length > 0 ? ` and used their ${copiedText(copied)}` : ''
    }`,
    author: input.author,
  })
  const notes = [
    { customerId: to.id, body: `Order #${o.number} moved here from ${labelOf(from)}` },
    ...(o.customerId
      ? [{ customerId: o.customerId, body: `Order #${o.number} moved to ${labelOf(to)}` }]
      : []),
  ]
  await ctx.tx
    .insert(customerNote)
    .values(notes.map((n) => ({ ...n, storeId: ctx.storeId, author: input.author })))
  await recordCustomerChange(ctx.tx, ctx.storeId, to.id, 'updated')
  if (o.customerId) await recordCustomerChange(ctx.tx, ctx.storeId, o.customerId, 'updated')
  return { ok: true, fromCustomerId: o.customerId, toCustomerId: to.id, changed: true, copied }
}

/**
 * Put the customer's email, phone and default shipping address on the order, keeping the
 * order's own value for anything the customer lacks. The address is skipped once anything is
 * packed (it is what went on the parcel), when they have no default, or when it is outside
 * India (the order contact edit takes Indian addresses only). Billing is left alone: an order
 * that bills its shipping address keeps doing so, a separate billing address stays.
 */
async function copyCustomerContact(
  ctx: StoreContext,
  o: { id: string; fulfillmentStatus: string; email: string | null; phone: string | null },
  to: { id: string; email: string | null; phone: string | null },
  author: string,
  opts: { secret: string; lockTax: boolean },
): Promise<CopiedContact[]> {
  const [book] = shippingAddressSettled(o)
    ? []
    : await ctx.tx
        .select()
        .from(customerAddress)
        .where(and(eq(customerAddress.customerId, to.id), eq(customerAddress.isDefault, true)))
        .orderBy(desc(customerAddress.updatedAt))
        .limit(1)
  const home = book && book.country === 'IN' ? book : null
  const email = to.email?.trim() || null
  // The parcel needs a mobile: their own phone, else the one on the address they saved.
  const phone = decryptCustomerPhone(to.phone, opts.secret)?.trim() || home?.phone || null
  const copied: CopiedContact[] = [
    ...(email ? (['email'] as const) : []),
    ...(phone ? (['phone'] as const) : []),
    ...(home ? (['address'] as const) : []),
  ]
  if (copied.length === 0) return copied
  await updateOrderContact(ctx, {
    orderId: o.id,
    // An empty name with no address leaves the parcel (and the customer's name) as it is.
    name: home?.name ?? '',
    email: email ?? o.email,
    phone: phone ?? o.phone,
    address: home
      ? {
          line1: home.line1,
          line2: home.line2,
          city: home.city,
          stateCode: home.stateCode,
          pincode: home.pincode,
        }
      : null,
    alsoUpdateCustomer: false,
    author,
    lockTax: opts.lockTax,
  })
  return copied
}

/**
 * The other customer of this store who has `email` (case-insensitive), for the contact edit's
 * "This email belongs to …" offer. Null when nobody, or the order's own customer, has it.
 */
export async function emailOwnerForOrder(
  ctx: StoreContext,
  input: { orderId: string; email: string },
): Promise<{ id: string; name: string | null; email: string | null } | null> {
  const email = input.email.trim().toLowerCase()
  if (!email) return null
  const [o] = await ctx.tx
    .select({ customerId: order.customerId })
    .from(order)
    .where(eq(order.id, input.orderId))
  if (!o) return null
  const [owner] = await ctx.tx
    .select({ id: customer.id, name: customer.name, email: customer.email })
    .from(customer)
    .where(
      and(
        sql`lower(${customer.email}) = ${email}`,
        isNull(customer.anonymisedAt),
        isNull(customer.mergedIntoId),
      ),
    )
    .limit(1)
  if (!owner || owner.id === o.customerId) return null
  return owner
}

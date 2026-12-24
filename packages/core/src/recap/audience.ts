/** SOURCE OF TRUTH: Year recap audience — WHAT: who a recap may go to on each channel (ordered in the year, in the chosen group, said yes to that channel, never unsubscribed) and the counts the admin shows / WHY: marketing consent is the law for offers; the send and the counts must agree */
import { customer } from '@commerce/db'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { decryptCustomerPhone } from '../customers/phone-crypto'
import { type AudienceKind, type AudienceMember, normalisePhone } from '../marketing/audience'
import { recapYearTotals } from './data'
import type { RecapAudience } from './schemas'

/** Whether a customer with this many orders in the year is in the chosen group. */
function inRecapAudience(orders: number, audience: RecapAudience): boolean {
  if (orders < 1) return false
  if (audience === 'repeat') return orders >= 2
  if (audience === 'first') return orders === 1
  return true
}

/** One recipient per address, consenting on `kind`, in the group, with orders in the year. */
export async function recapAudience(
  ctx: StoreContext,
  input: { year: number; audience: RecapAudience; kind: AudienceKind },
  secret: string,
): Promise<AudienceMember[]> {
  const totals = await recapYearTotals(ctx, input.year)
  if (totals.customers === 0) return []
  const consent =
    input.kind === 'email'
      ? and(eq(customer.acceptsMarketing, true), sql`${customer.email} is not null`)
      : and(eq(customer.acceptsWhatsapp, true), sql`${customer.phone} is not null`)
  const rows = await ctx.tx
    .select({ id: customer.id, name: customer.name, email: customer.email, phone: customer.phone })
    .from(customer)
    .where(and(consent, isNull(customer.unsubscribedAt), isNull(customer.anonymisedAt)))
  const seen = new Set<string>()
  const out: AudienceMember[] = []
  for (const r of rows) {
    if (!inRecapAudience(totals.orders.get(r.id) ?? 0, input.audience)) continue
    const to =
      input.kind === 'email'
        ? r.email?.trim().toLowerCase()
        : normalisePhone(decryptCustomerPhone(r.phone, secret))
    if (!to || seen.has(to)) continue
    seen.add(to)
    out.push({ customerId: r.id, name: r.name, to })
  }
  return out
}

export type RecapCounts = {
  /** Customers with orders in the year, by group. */
  all: number
  repeat: number
  first: number
  /** Of the chosen group, how many each channel may reach. */
  email: number
  whatsapp: number
}

export async function recapCounts(
  ctx: StoreContext,
  input: { year: number; audience: RecapAudience },
  secret: string,
): Promise<RecapCounts> {
  const totals = await recapYearTotals(ctx, input.year)
  // One after the other: both run on the same transaction.
  const email = await recapAudience(ctx, { ...input, kind: 'email' }, secret)
  const whatsapp = await recapAudience(ctx, { ...input, kind: 'whatsapp' }, secret)
  return {
    all: totals.customers,
    repeat: totals.repeat,
    first: totals.first,
    email: email.length,
    whatsapp: whatsapp.length,
  }
}

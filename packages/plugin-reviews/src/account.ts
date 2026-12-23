import type { StoreTx } from '@commerce/db'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { review } from './schema'

/** A review this shopper already wrote: its stars, and whether it is live or waits. */
export type BuyerReview = { rating: number; status: string }

/**
 * The reviews one shopper already wrote for these products, by product id: by their account,
 * or by their email (the same rule `submitReview` uses for "one review per person per
 * product"). The account order page uses it for "You reviewed this".
 */
export async function buyerReviews(
  tx: StoreTx,
  input: { customerId: string; email: string | null | undefined; productIds: string[] },
): Promise<Map<string, BuyerReview>> {
  const ids = [...new Set(input.productIds)]
  if (ids.length === 0) return new Map()
  const email = input.email?.trim().toLowerCase() || null
  const rows = await tx
    .select({ productId: review.productId, rating: review.rating, status: review.status })
    .from(review)
    .where(
      and(
        inArray(review.productId, ids),
        or(
          eq(review.customerId, input.customerId),
          email ? sql`lower(${review.reviewerEmail}) = ${email}` : undefined,
        ),
      ),
    )
  const out = new Map<string, BuyerReview>()
  for (const r of rows) {
    if (r.productId && !out.has(r.productId)) {
      out.set(r.productId, { rating: r.rating, status: r.status })
    }
  }
  return out
}

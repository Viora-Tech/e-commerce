'use server'

import 'server-only'

import { settingsSecret } from '@commerce/config'
import { getCustomerOrder } from '@commerce/core'
import {
  buyerReviews,
  openPhotoToken,
  parseReviewForm,
  purchaseOf,
  ReviewRejected,
  reviewsState,
  submitReview,
} from '@commerce/plugin-reviews/server'
import type { LeaveReviewError } from './account-review-words'
import { orderLineProducts, reviewableOrder } from './account-reviews'
import { currentCustomer } from './customer-session'
import { rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/*
 * "Leave a review" from the account order page. The shopper is the signed-in customer (never
 * an email-link token); the order must be theirs, delivered, and hold the product, and the
 * Reviews app's own `purchaseOf` must find the purchase. The review then goes through the app's
 * `submitReview`, so its one-review-per-product rule, daily limit, photo checks and
 * publishing setting (publish, or hold for the shop to approve) all apply as on the product page.
 */

/** The fields a wrong value is shown under. */
type ReviewField = 'rating' | 'body' | 'name' | 'title'

export type LeaveReviewResult =
  | { ok: true; status: 'published' | 'pending' }
  | { ok: false; error: LeaveReviewError; field?: ReviewField }

const SUBMIT_RULE = { limit: 10, windowMs: 60 * 60_000 }
const FIELDS = new Set<string>(['rating', 'body', 'name', 'title'])

const fail = (error: LeaveReviewError, field?: ReviewField): LeaveReviewResult =>
  field ? { ok: false, error, field } : { ok: false, error }

/** The app's reasons, as the sheet words them. */
function rejected(err: ReviewRejected): LeaveReviewResult {
  switch (err.reason) {
    case 'already':
      return fail('already')
    case 'not_allowed':
    case 'product':
      return fail('not_bought')
    case 'limit':
      return fail('limit')
    default:
      return err.field && FIELDS.has(err.field)
        ? fail(err.field as ReviewField, err.field as ReviewField)
        : fail('generic')
  }
}

/** Sends one review (form fields `order_number`, `product_id`, `rating`, `title`, `body`, `name`, `photos`). */
export async function leaveReviewAction(form: FormData): Promise<LeaveReviewResult> {
  const storeId = await requestStoreId()
  const me = await currentCustomer(storeId)
  if (!me) return fail('signin')
  if (!(await rateLimited('review-submit:customer', `${storeId}:${me.id}`, SUBMIT_RULE)).ok) {
    return fail('busy')
  }
  const number = Number(form.get('order_number'))
  const parsed = parseReviewForm(form, { emailKnown: true })
  if (!parsed.ok) {
    return FIELDS.has(parsed.field)
      ? fail(parsed.field as ReviewField, parsed.field as ReviewField)
      : fail('generic')
  }
  const { productId } = parsed.value
  const secret = settingsSecret()
  const photoMediaIds = form
    .getAll('photos')
    .map((t) => openPhotoToken(secret, t, storeId))
    .filter((id): id is string => id !== null)
  try {
    return await inStore(storeId, async (tx): Promise<LeaveReviewResult> => {
      const ctx = { storeId, tx }
      const state = await reviewsState(tx, storeId)
      if (!state.installed) return fail('off')
      const o = await getCustomerOrder(ctx, me.id, number)
      if (!o || !reviewableOrder(o)) return fail('not_bought')
      const products = await orderLineProducts(
        ctx,
        o.lines.map((l) => l.variantId),
      )
      if (![...products.values()].includes(productId)) return fail('not_bought')
      const email = me.email ?? o.email
      // The app's own purchase check: an open or completed order of theirs holds the product.
      const bought = await purchaseOf(tx, { productId, customerId: me.id, email: me.email })
      if (!bought) return fail('not_bought')
      const done = await buyerReviews(tx, { customerId: me.id, email, productIds: [productId] })
      if (done.has(productId)) return fail('already')
      const saved = await submitReview(
        tx,
        storeId,
        {
          ...parsed.value,
          email: email ?? '',
          photoMediaIds,
          customer: { id: me.id, email },
        },
        state.settings,
      )
      return { ok: true, status: saved.status }
    })
  } catch (err) {
    if (err instanceof ReviewRejected) return rejected(err)
    return fail('generic')
  }
}

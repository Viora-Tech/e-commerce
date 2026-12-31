import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  answerCodConfirmation,
  confirmNewsletterSignup,
  enrolSubscriber,
  orderViewToken,
  resubscribeCustomer,
  thankYouPath,
  unsubscribeCustomer,
  verifyUnsubscribeToken,
} from '@commerce/core'
import { order } from '@commerce/db'
import { openUnsubscribeToken, optOutOfReviewEmails } from '@commerce/plugin-reviews/server'
import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { nudgeOutbox } from './outbox'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'
import { contactMatches, orderNumberFrom } from './track-order'

/*
 * What the buttons on the emailed-link pages (COD confirm, newsletter confirm, unsubscribe, stop
 * review emails) and the track-order form do. Each is shared by two callers: the Next server
 * action the React page posts to, and the plain POST under `/theme-actions/<name>`
 * (`plain-form-actions.ts`) that a page drawn without React (storefront-rs) posts to. The store
 * is always the one the hostname resolved to (`requestStoreId`), never one the browser sends,
 * and every token is checked again here. Each returns where to go next (or nothing); the caller
 * either `redirect()`s there (server action) or answers 303 (plain form).
 */

/** A shopper answers once or twice; the limit only stops a script hammering one link. */
const COD_ANSWER_RULE = { limit: 10, windowMs: 10 * 60_000 }
/** A few honest typos a minute; enough to stop anyone walking the order numbers. */
const LOOKUP_IP_RULE = { limit: 10, windowMs: 60_000 }

export type CodAnswer = 'confirm' | 'cancel'
export type TrackOrderState = { status: 'idle' | 'not-found' | 'limited' }

/**
 * The COD confirm page's two buttons (COD & RTO app). The token names the order and is checked
 * again in core; a cancel cancels the order (its stock goes back), so the outbox is woken for the
 * cancellation message. Returns the confirm page to show next, with `?done=` once answered.
 */
export async function answerCod(token: string, answer: CodAnswer): Promise<string> {
  const storeId = await requestStoreId()
  const page = `/cod/${encodeURIComponent(token)}`
  const limit = await rateLimited('cod-answer:ip', clientIp(await headers()), COD_ANSWER_RULE)
  if (!limit.ok) return page
  const result = await inStore(storeId, (tx) =>
    answerCodConfirmation({ storeId, tx }, token, settingsSecret(), answer),
  )
  if (result.ok && result.status === 'cancelled') await nudgeOutbox(storeId)
  const done = result.ok ? result.status : result.reason
  return `${page}?done=${done}`
}

/**
 * The newsletter confirm page's button: consent, the newsletter and interest tags and the welcome
 * automation. A bad or expired token changes nothing; a second press finds it already confirmed
 * and enrols nobody twice. Returns the confirm page, which then shows the confirmed state.
 */
export async function confirmNewsletter(token: string): Promise<string> {
  const storeId = await requestStoreId()
  const secret = settingsSecret()
  await inStore(storeId, async (tx) => {
    const confirmed = await confirmNewsletterSignup(tx, storeId, token, secret)
    if (confirmed.ok && !confirmed.alreadyConfirmed) {
      await enrolSubscriber(tx, storeId, confirmed.email, secret)
    }
  })
  revalidatePath(`/newsletter/confirm/${token}`)
  return `/newsletter/confirm/${encodeURIComponent(token)}`
}

/**
 * The unsubscribe page's buttons. The token names the store and customer and is checked against
 * the store the request's hostname resolves to, so a link from one store can never change a
 * customer of another. Returns the unsubscribe page, which shows the new state.
 */
export async function changeSubscription(
  token: string,
  to: 'unsubscribe' | 'resubscribe',
): Promise<string> {
  const storeId = await requestStoreId()
  const v = verifyUnsubscribeToken(token, settingsSecret())
  if (v && v.storeId === storeId) {
    const change = to === 'unsubscribe' ? unsubscribeCustomer : resubscribeCustomer
    await inStore(storeId, (tx) => change(tx, v.customerId))
    revalidatePath(`/unsubscribe/${token}`)
  }
  return `/unsubscribe/${encodeURIComponent(token)}`
}

/**
 * The stop-review-emails button (Reviews app). The signed link names the store and the review
 * request; it is checked against the store the hostname resolves to, so a link from one store
 * never changes another's.
 */
export async function stopReviewEmails(token: string): Promise<string> {
  const storeId = await requestStoreId()
  const requestId = openUnsubscribeToken(settingsSecret(), token, storeId)
  if (requestId) await inStore(storeId, (tx) => optOutOfReviewEmails(tx, requestId))
  return `/reviews/unsubscribe?t=${encodeURIComponent(token)}&done=1`
}

/**
 * Finds an order by its number and the email or mobile it was placed with: its status page link
 * (signed, per order; the caller moves the token into the page's cookie). A wrong pair says only
 * "not found", whichever half was wrong, so the form cannot be used to learn which numbers exist.
 */
export async function findTrackedOrder(
  form: FormData,
): Promise<{ status: 'not-found' | 'limited' } | { href: string }> {
  const storeId = await requestStoreId()
  const limit = await rateLimited('track-order:ip', clientIp(await headers()), LOOKUP_IP_RULE)
  if (!limit.ok) return { status: 'limited' }

  const number = orderNumberFrom(String(form.get('number') ?? ''))
  const contact = String(form.get('contact') ?? '')
  if (number === null || !contact.trim()) return { status: 'not-found' }

  const found = await inStore(storeId, async (tx) => {
    const [o] = await tx
      .select({ id: order.id, email: order.email, phone: order.phone })
      .from(order)
      .where(eq(order.number, number))
    return o && contactMatches(contact, o) ? o.id : null
  })
  if (!found) return { status: 'not-found' }
  return { href: thankYouPath(number, orderViewToken(found, settingsSecret())) }
}

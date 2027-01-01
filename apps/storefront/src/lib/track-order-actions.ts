'use server'

import 'server-only'

import { redirectToOrderPage } from './order-view-cookie'
import { findTrackedOrder, type TrackOrderState } from './token-page-answers'

export type { TrackOrderState }

/**
 * The track-order form. The body is `findTrackedOrder`, shared with the plain form post
 * `/theme-actions/track-order` (`plain-form-actions.ts`); a match opens the order's status page
 * with its token in the page's cookie.
 */
export async function trackOrderAction(
  _state: TrackOrderState,
  form: FormData,
): Promise<TrackOrderState> {
  const found = await findTrackedOrder(form)
  if ('href' in found) return redirectToOrderPage(found.href)
  return found
}

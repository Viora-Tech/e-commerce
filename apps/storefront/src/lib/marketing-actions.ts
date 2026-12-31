'use server'

import 'server-only'

import { changeSubscription } from './token-page-answers'

/**
 * The unsubscribe page's buttons. The body is `changeSubscription`, shared with the plain form
 * posts `/theme-actions/unsubscribe` and `/theme-actions/resubscribe` (`plain-form-actions.ts`).
 * The React page re-renders in place, so the page path it returns is not used here.
 */
export async function unsubscribeAction(token: string) {
  await changeSubscription(token, 'unsubscribe')
}

export async function resubscribeAction(token: string) {
  await changeSubscription(token, 'resubscribe')
}

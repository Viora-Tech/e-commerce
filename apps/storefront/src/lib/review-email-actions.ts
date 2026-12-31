'use server'

import 'server-only'

import { redirect } from 'next/navigation'
import { stopReviewEmails } from './token-page-answers'

/**
 * The stop-review-emails button (Reviews app). The body is `stopReviewEmails`, shared with the
 * plain form post `/theme-actions/review-stop` (`plain-form-actions.ts`).
 */
export async function stopReviewEmailsAction(token: string) {
  redirect(await stopReviewEmails(token))
}

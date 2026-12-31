'use server'

import 'server-only'

import { redirect } from 'next/navigation'
import { answerCod } from './token-page-answers'

/**
 * The COD confirm page's two buttons (COD & RTO app). The body is `answerCod`, shared with the
 * plain form post `/theme-actions/cod-answer` (`plain-form-actions.ts`).
 */
export async function answerCodAction(token: string, answer: 'confirm' | 'cancel') {
  redirect(await answerCod(token, answer))
}

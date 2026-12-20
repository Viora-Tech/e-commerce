/** SOURCE OF TRUTH: opening a hand-added affiliate's account at sign-in — WHAT: after a sign-in that just proved an email (code, sign-in link, Google, Facebook or Apple with a verified email), joins the affiliate the merchant added with that email to this customer / WHY: the customer's saved email proves nothing (staff and checkout type it too), so this runs only at the moment of proof, and it never stops a sign-in */
import 'server-only'
import { linkProvenAffiliate } from '@commerce/plugin-affiliates/server'
import { inStore } from './store-context'

export async function linkAffiliateByProvenEmail(
  storeId: string,
  customerId: string,
  provenEmail: string,
): Promise<void> {
  try {
    await inStore(storeId, (tx) => linkProvenAffiliate(tx, storeId, customerId, provenEmail))
  } catch (err) {
    console.error('[affiliates] could not link the affiliate at sign-in', err)
  }
}

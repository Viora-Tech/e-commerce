'use server'

import 'server-only'

import { CLAIM_MESSAGE_MAX, CommerceError, sendClaimMessage } from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { claimMessagesContent } from '@/data/claim-messages'
import { currentCustomer } from './customer-session'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

const copy = claimMessagesContent

/** A customer's messages on claims: a burst is fine, a flood is not (per shopper and per IP). */
const RULE = { limit: 10, windowMs: 10 * 60 * 1000 }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The signed-in customer writes on one of their warranty claims. The store comes from the proxy's
 * header and the customer from the session; core refuses a claim that is not on their order.
 */
export async function sendClaimMessageAction(input: {
  claimId: string
  orderNumber: number
  requestNumber: number
  body: string
}): Promise<{ error: string } | { ok: true }> {
  const storeId = await requestStoreId()
  const me = await currentCustomer(storeId)
  if (!me) redirect('/account/login')
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  if (!body) return { error: copy.emptyBody }
  if (body.length > CLAIM_MESSAGE_MAX || !UUID.test(String(input.claimId))) {
    return { error: copy.failed }
  }
  const ip = clientIp(await headers())
  const [byShopper, byIp] = await Promise.all([
    rateLimited('claim-message:customer', me.id, RULE),
    rateLimited('claim-message:ip', ip, RULE),
  ])
  if (!byShopper.ok || !byIp.ok) return { error: copy.rateLimited }
  try {
    await inStore(storeId, (tx) =>
      sendClaimMessage({ storeId, tx }, String(input.claimId), {
        side: 'customer',
        customerId: me.id,
        body,
      }),
    )
  } catch (err) {
    return { error: err instanceof CommerceError ? err.message : copy.failed }
  }
  revalidatePath(
    `/account/orders/${Number(input.orderNumber)}/requests/${Number(input.requestNumber)}`,
  )
  return { ok: true }
}

'use server'

import 'server-only'

import { answerOffer, CommerceError, ExchangeSoldOut } from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { aftercareContent } from '@/data/aftercare'
import { tooManyRequests } from './aftercare-owner'
import {
  type ExchangeInput,
  type RequestResult,
  sendExchangeRequest,
  sendWarrantyClaim,
  type WarrantyInput,
} from './aftercare-submit'
import { checkClaimFile } from './claim-file-rules'
import { claimFileGate, claimFolder, claimStorage } from './claim-files'
import { currentCustomer } from './customer-session'
import { nudgeOutbox } from './outbox'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

export type { ExchangeInput, WarrantyInput } from './aftercare-submit'

/*
 * Exchange and warranty claim actions. The store comes from the proxy's `x-store-id` header and
 * the shopper from the session, never from the form; an address is one of the shopper's own.
 * The work itself is shared with the public "Return or claim" page (`aftercare-submit.ts`).
 */

const errors = aftercareContent.errors

type Failed = { error: string; soldOut?: string }

async function shopper(storeId: string) {
  const me = await currentCustomer(storeId)
  if (!me) redirect('/account/login')
  return me
}

function failure(err: unknown): Failed {
  if (err instanceof ExchangeSoldOut) return { error: err.message, soldOut: err.variantTitle }
  return { error: err instanceof CommerceError ? err.message : errors.generic }
}

/** Lands on the request's own page, or hands the refusal back to the form. */
function landOn(orderNumber: number, r: RequestResult): Failed {
  if (!r.ok) return r.soldOut ? { error: r.error, soldOut: r.soldOut } : { error: r.error }
  revalidatePath(`/account/orders/${orderNumber}`)
  redirect(`/account/orders/${orderNumber}/requests/${r.number}?sent=1`)
}

/** Ask for another size or colour; on success the shopper lands on the request's own page. */
export async function submitExchangeAction(input: ExchangeInput): Promise<Failed> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  const r = await sendExchangeRequest(storeId, { customerId: me.id, orderId: null }, input)
  return landOn(input.orderNumber, r)
}

/** Send a warranty claim; on success the shopper lands on the claim's own page. */
export async function submitWarrantyAction(input: WarrantyInput): Promise<Failed> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  const r = await sendWarrantyClaim(storeId, { customerId: me.id, orderId: null }, input)
  return landOn(input.orderNumber, r)
}

/** Yes or no to what the shop offered when the wanted size sold out. */
export async function answerOfferAction(
  requestId: string,
  orderNumber: number,
  yes: boolean,
): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  if (await tooManyRequests({ customerId: me.id, orderId: null })) {
    return { error: errors.rateLimited }
  }
  try {
    await inStore(storeId, (tx) =>
      answerOffer({ storeId, tx }, requestId, { yes: yes === true, customerId: me.id }),
    )
  } catch (err) {
    return failure(err)
  }
  await nudgeOutbox(storeId)
  revalidatePath(`/account/orders/${orderNumber}`, 'layout')
}

type VideoUpload = {
  ok: true
  url: string
  upload: { url: string; method: string; headers: Record<string, string> }
}

/** Where the browser sends a video too big for the shop's own server. */
export async function startClaimVideoAction(file: {
  type: string
  size: number
}): Promise<VideoUpload | { ok: false; error: string }> {
  const storeId = await requestStoreId()
  const refused = await claimFileGate(storeId)
  if (refused) return { ok: false, error: refused }
  const check = checkClaimFile(file)
  if (!check.ok || !check.video) return { ok: false, error: errors.videoSize }
  try {
    const storage = await claimStorage(storeId)
    const key = `${claimFolder(storeId)}${crypto.randomUUID()}.${check.ext}`
    const {
      url,
      method,
      headers: sent,
    } = await storage.presignUpload({
      key,
      contentType: file.type.toLowerCase(),
      size: file.size,
    })
    if (method !== 'PUT') return { ok: false, error: errors.videoFailed }
    return { ok: true, url: storage.publicUrl(key), upload: { url, method, headers: sent } }
  } catch {
    return { ok: false, error: errors.videoFailed }
  }
}

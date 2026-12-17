'use server'

import 'server-only'

import {
  answerOffer,
  CommerceError,
  ExchangeSoldOut,
  getCustomerOrder,
  listAddresses,
  requestExchange,
  requestWarranty,
  type StoreContext,
  type WarrantyProblem,
} from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { aftercareContent } from '@/data/aftercare'
import { CLAIM_PHOTOS, CLAIM_VIDEO_MAX_BYTES, checkClaimFile } from './claim-file-rules'
import { claimFileGate, claimFolder, claimStorage } from './claim-files'
import { currentCustomer } from './customer-session'
import { nudgeOutbox } from './outbox'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/*
 * Exchange and warranty claim actions. The store comes from the proxy's `x-store-id` header and
 * the shopper from the session, never from the form; an address is one of the shopper's own.
 */

const errors = aftercareContent.errors
const REQUEST_RULE = { limit: 10, windowMs: 10 * 60 * 1000 }

type Failed = { error: string; soldOut?: string }

async function shopper(storeId: string) {
  const me = await currentCustomer(storeId)
  if (!me) redirect('/account/login')
  return me
}

/** Shares the return form's limits, so the three forms together stay inside one allowance. */
async function tooMany(customerId: string): Promise<boolean> {
  const ip = clientIp(await headers())
  const [byCustomer, byIp] = await Promise.all([
    rateLimited('return-request:customer', customerId, REQUEST_RULE),
    rateLimited('return-request:ip', ip, REQUEST_RULE),
  ])
  return !byCustomer.ok || !byIp.ok
}

/** One of the shopper's saved addresses; undefined keeps the order's own. */
async function chosenAddress(ctx: StoreContext, customerId: string, id: string | null) {
  if (!id) return undefined
  const a = (await listAddresses(ctx, customerId)).find((x) => x.id === id)
  if (!a) throw new CommerceError('ADDRESS_NOT_FOUND', errors.generic)
  return {
    name: a.name,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    stateCode: a.stateCode,
    pincode: a.pincode,
    phone: a.phone,
  }
}

function failure(err: unknown): Failed {
  if (err instanceof ExchangeSoldOut) return { error: err.message, soldOut: err.variantTitle }
  return { error: err instanceof CommerceError ? err.message : errors.generic }
}

export type ExchangeInput = {
  orderNumber: number
  orderLineId: string
  quantity: number
  variantId: string
  wantedPickup: 'courier' | 'customer'
  addressId: string | null
}

/** Ask for another size or colour; on success the shopper lands on the request's own page. */
export async function submitExchangeAction(input: ExchangeInput): Promise<Failed> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  if (await tooMany(me.id)) return { error: errors.rateLimited }
  let number: number
  try {
    const row = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await getCustomerOrder(ctx, me.id, input.orderNumber)
      if (!found) return null
      return requestExchange(ctx, {
        orderId: found.id,
        orderLineId: input.orderLineId,
        quantity: input.quantity,
        variantId: input.variantId,
        wantedPickup: input.wantedPickup === 'customer' ? 'customer' : 'courier',
        address: await chosenAddress(ctx, me.id, input.addressId),
        customerId: me.id,
      })
    })
    if (!row) return { error: errors.generic }
    number = row.number
  } catch (err) {
    return failure(err)
  }
  await nudgeOutbox(storeId)
  revalidatePath(`/account/orders/${input.orderNumber}`)
  redirect(`/account/orders/${input.orderNumber}/requests/${number}?sent=1`)
}

export type WarrantyInput = {
  orderNumber: number
  orderLineId: string
  problem: WarrantyProblem
  note: string
  photos: string[]
  videoUrl: string | null
  serialNumber: string
  wantedPickup: 'courier' | 'customer'
  addressId: string | null
}

/** Send a warranty claim; on success the shopper lands on the claim's own page. */
export async function submitWarrantyAction(input: WarrantyInput): Promise<Failed> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  if (await tooMany(me.id)) return { error: errors.rateLimited }
  let number: number
  try {
    // Only files this shop's storage holds under its returns folder; never an outside URL.
    const storage = await claimStorage(storeId)
    const prefix = storage.publicUrl(claimFolder(storeId))
    const own = (u: string) => u.startsWith(prefix) && !u.includes('..')
    const video = input.videoUrl && own(input.videoUrl) ? input.videoUrl : null
    if (video) {
      // A big video went to storage from the browser: read its real size before keeping it.
      const saved = await storage.head(`${claimFolder(storeId)}${video.slice(prefix.length)}`)
      if (!saved) return { error: errors.videoFailed }
      if (saved.size > CLAIM_VIDEO_MAX_BYTES) return { error: errors.videoSize }
    }
    const row = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await getCustomerOrder(ctx, me.id, input.orderNumber)
      if (!found) return null
      return requestWarranty(ctx, {
        orderId: found.id,
        orderLineId: input.orderLineId,
        problem: input.problem,
        note: input.note.slice(0, 1000),
        photos: input.photos.filter(own).slice(0, CLAIM_PHOTOS),
        videoUrl: video,
        serialNumber: input.serialNumber.slice(0, 100),
        wantedPickup: input.wantedPickup === 'customer' ? 'customer' : 'courier',
        address: await chosenAddress(ctx, me.id, input.addressId),
        requestedBy: 'customer',
        customerId: me.id,
      })
    })
    if (!row) return { error: errors.generic }
    number = row.number
  } catch (err) {
    return failure(err)
  }
  await nudgeOutbox(storeId)
  revalidatePath(`/account/orders/${input.orderNumber}`)
  redirect(`/account/orders/${input.orderNumber}/requests/${number}?sent=1`)
}

/** Yes or no to what the shop offered when the wanted size sold out. */
export async function answerOfferAction(
  requestId: string,
  orderNumber: number,
  yes: boolean,
): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  const me = await shopper(storeId)
  if (await tooMany(me.id)) return { error: errors.rateLimited }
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

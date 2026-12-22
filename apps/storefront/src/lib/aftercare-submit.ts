import 'server-only'

import {
  CommerceError,
  ExchangeSoldOut,
  listAddresses,
  type ReturnPreference,
  requestExchange,
  requestReturn,
  requestWarranty,
  type StoreContext,
  type WarrantyProblem,
} from '@commerce/core'
import { aftercareContent } from '@/data/aftercare'
import { returnsContent } from '@/data/returns'
import { type AftercareOwner, ownedOrder, tooManyRequests } from './aftercare-owner'
import {
  CLAIM_NOTE_MIN,
  CLAIM_PHOTOS,
  CLAIM_VIDEO_MAX_BYTES,
  cleanClaimLinks,
} from './claim-file-rules'
import { claimFolder, claimStorage } from './claim-files'
import { nudgeOutbox } from './outbox'
import { RETURN_NOTE_MIN } from './return-rules'
import { inStore } from './store-context'

/*
 * The work behind every return, exchange and warranty request from the shop: the account pages
 * (signed in) and the public "Return or claim" page (signed in or holding its order cookie). The
 * actions only differ in who the owner is and where the shopper lands afterwards.
 */

const errors = aftercareContent.errors

/** A request was opened: its number (R-14) and where it stands (auto-approve may have run). */
export type SentRequest = { ok: true; number: number; status: string }
export type RequestFailed = { ok: false; error: string; soldOut?: string }
export type RequestResult = SentRequest | RequestFailed

export type ReturnRequestInput = {
  orderNumber: number
  lines: { orderLineId: string; quantity: number }[]
  /** A built-in code, or `custom:<words>` for one of the store's own reasons. */
  reason: string
  note: string
  photos: string[]
  preference: ReturnPreference
  /** For an exchange: the variant wanted instead, per order line. */
  exchange: { orderLineId: string; variantId: string }[]
  /** The unboxing video, from the public page (the account form has none yet). */
  videoUrl?: string | null | undefined
}

export type ExchangeInput = {
  orderNumber: number
  orderLineId: string
  quantity: number
  variantId: string
  wantedPickup: 'courier' | 'customer'
  addressId: string | null
  /** The shopper's own words, from the public page (the account form has none). */
  note?: string | undefined
}

export type WarrantyInput = {
  orderNumber: number
  orderLineId: string
  problem: WarrantyProblem
  note: string
  photos: string[]
  videoUrl: string | null
  /** Links to photos or a video too big to upload (Google Drive, YouTube...). */
  links?: string[] | undefined
  serialNumber: string
  wantedPickup: 'courier' | 'customer'
  addressId: string | null
}

const failed = (error: string): RequestFailed => ({ ok: false, error })

function failure(err: unknown): RequestFailed {
  if (err instanceof ExchangeSoldOut) {
    return { ok: false, error: err.message, soldOut: err.variantTitle }
  }
  return failed(err instanceof CommerceError ? err.message : errors.generic)
}

/** One of the signed-in shopper's saved addresses; undefined keeps the order's own. */
async function chosenAddress(ctx: StoreContext, owner: AftercareOwner, id: string | null) {
  if (!id || !owner.customerId) return undefined
  const a = (await listAddresses(ctx, owner.customerId)).find((x) => x.id === id)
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

/**
 * Only files this shop's storage holds under its returns folder; never an outside URL. The
 * video is checked for its real size, since a big one went to storage from the browser.
 */
async function ownFiles(storeId: string, videoUrl: string | null | undefined) {
  const storage = await claimStorage(storeId)
  const prefix = storage.publicUrl(claimFolder(storeId))
  const own = (u: string) => u.startsWith(prefix) && !u.includes('..')
  const video = videoUrl && own(videoUrl) ? videoUrl : null
  if (!video) return { own, video, refused: null }
  const saved = await storage.head(`${claimFolder(storeId)}${video.slice(prefix.length)}`)
  const refused = !saved
    ? errors.videoFailed
    : saved.size > CLAIM_VIDEO_MAX_BYTES
      ? errors.videoSize
      : null
  return { own, video, refused }
}

async function done(storeId: string, row: { number: number; status: string } | null) {
  if (!row) return failed(errors.generic)
  await nudgeOutbox(storeId)
  return { ok: true as const, number: row.number, status: row.status }
}

/** Items back for a refund (or, on the old form, a swap noted on the return). */
export async function sendReturnRequest(
  storeId: string,
  owner: AftercareOwner,
  input: ReturnRequestInput,
): Promise<RequestResult> {
  if (await tooManyRequests(owner)) return failed(returnsContent.form.errors.rateLimited)
  const refuse = returnsContent.form.errors
  if (!input.lines.some((l) => l.quantity > 0)) return failed(refuse.noItems)
  // Every return says in the shopper's own words what happened, like a warranty claim.
  if (input.note.trim().length < RETURN_NOTE_MIN) return failed(refuse.noNote)
  try {
    const { own, video, refused } = await ownFiles(storeId, input.videoUrl)
    if (refused) return failed(refused)
    // ...and shows it: at least one photo held by this shop's storage.
    const photos = input.photos.filter(own).slice(0, 3)
    if (photos.length === 0) return failed(refuse.noPhoto)
    const row = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await ownedOrder(ctx, owner, input.orderNumber)
      if (!found) return null
      return requestReturn(ctx, {
        orderId: found.id,
        lines: input.lines.filter((l) => l.quantity > 0),
        reason: input.reason,
        note: input.note.slice(0, 1000),
        photos,
        videoUrl: video,
        requestedBy: 'customer',
        customerId: found.customerId ?? undefined,
        preference: input.preference,
        exchange: input.preference === 'exchange' ? input.exchange.slice(0, 100) : [],
      })
    })
    return done(storeId, row)
  } catch (err) {
    return failure(err)
  }
}

/** Another size or colour of one item. */
export async function sendExchangeRequest(
  storeId: string,
  owner: AftercareOwner,
  input: ExchangeInput,
  /** Shown when the order has no customer to hold the exchange to (an old guest order). */
  noCustomer: string = errors.generic,
): Promise<RequestResult> {
  if (await tooManyRequests(owner)) return failed(errors.rateLimited)
  try {
    const row = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await ownedOrder(ctx, owner, input.orderNumber)
      if (!found) return null
      if (!found.customerId) throw new CommerceError('NO_CUSTOMER', noCustomer)
      return requestExchange(ctx, {
        orderId: found.id,
        orderLineId: input.orderLineId,
        quantity: input.quantity,
        variantId: input.variantId,
        wantedPickup: input.wantedPickup === 'customer' ? 'customer' : 'courier',
        address: await chosenAddress(ctx, owner, input.addressId),
        note: input.note?.slice(0, 1000) || null,
        customerId: found.customerId,
      })
    })
    return done(storeId, row)
  } catch (err) {
    return failure(err)
  }
}

/** A warranty claim for one faulty item. */
export async function sendWarrantyClaim(
  storeId: string,
  owner: AftercareOwner,
  input: WarrantyInput,
  noCustomer: string = errors.generic,
): Promise<RequestResult> {
  if (await tooManyRequests(owner)) return failed(errors.rateLimited)
  // Every claim says in the shopper's own words what happened.
  if (input.note.trim().length < CLAIM_NOTE_MIN) return failed(errors.noNote)
  try {
    const { own, video, refused } = await ownFiles(storeId, input.videoUrl)
    if (refused) return failed(refused)
    const row = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await ownedOrder(ctx, owner, input.orderNumber)
      if (!found) return null
      if (!found.customerId) throw new CommerceError('NO_CUSTOMER', noCustomer)
      return requestWarranty(ctx, {
        orderId: found.id,
        orderLineId: input.orderLineId,
        problem: input.problem,
        note: input.note.slice(0, 1000),
        photos: input.photos.filter(own).slice(0, CLAIM_PHOTOS),
        videoUrl: video,
        links: cleanClaimLinks(input.links),
        serialNumber: input.serialNumber.slice(0, 100),
        wantedPickup: input.wantedPickup === 'customer' ? 'customer' : 'courier',
        address: await chosenAddress(ctx, owner, input.addressId),
        requestedBy: 'customer',
        customerId: found.customerId,
      })
    })
    return done(storeId, row)
  } catch (err) {
    return failure(err)
  }
}

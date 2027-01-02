import { WARRANTY_PROBLEMS } from '@commerce/core/return-reasons'
import type { ExchangeInput, ReturnRequestInput, WarrantyInput } from './aftercare-submit'

/*
 * The requests the Rust storefront's account forms post as JSON, read into the input React's
 * forms hand their server actions: the return (`/theme-actions/return-request`, `return_form.js`,
 * `submitReturnAction`), the exchange (`/theme-actions/exchange-request`, `exchange_form.js`,
 * `submitExchangeAction`) and the warranty claim (`/theme-actions/warranty-request`,
 * `warranty_form.js`, `submitWarrantyAction`), all in `apps/storefront-rs/src/pages/render/account/`.
 * Only the shape is checked here; `sendReturnRequest` / `sendExchangeRequest` / `sendWarrantyClaim`
 * and the core calls behind them check every rule (the order, the window, the cover, the reasons,
 * the quantities, the stock, the address, the proof) as they do for React's forms.
 */

const LINE_ID = /^[0-9a-f-]{1,64}$/i
const MAX_LINES = 100
const MAX_PHOTOS = 3

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max ? v : null

/** The posted body as `ReturnRequestInput` (a money-back return, as the account form asks), or null. */
export function returnRequestInput(body: unknown): ReturnRequestInput | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const orderNumber = b.orderNumber
  if (typeof orderNumber !== 'number' || !Number.isInteger(orderNumber)) return null
  if (orderNumber < 1 || orderNumber > 999_999_999) return null
  if (!Array.isArray(b.lines) || b.lines.length > MAX_LINES) return null
  const lines: ReturnRequestInput['lines'] = []
  for (const l of b.lines as unknown[]) {
    const line = (l ?? {}) as Record<string, unknown>
    const id = text(line.orderLineId, 64)
    const quantity = line.quantity
    if (!id || !LINE_ID.test(id)) return null
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 0) return null
    if (quantity > 10_000) return null
    lines.push({ orderLineId: id, quantity })
  }
  const reason = text(b.reason, 200)
  const note = text(b.note, 5000)
  if (reason === null || note === null) return null
  if (!Array.isArray(b.photos) || b.photos.length > MAX_PHOTOS) return null
  const photos: string[] = []
  for (const p of b.photos as unknown[]) {
    const url = text(p, 2048)
    if (!url) return null
    photos.push(url)
  }
  return { orderNumber, lines, reason, note, photos, preference: 'refund', exchange: [] }
}

/** The posted body as `ExchangeInput` (the account form sends no note), or null. */
export function exchangeRequestInput(body: unknown): ExchangeInput | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const { orderNumber, quantity, wantedPickup } = b
  if (typeof orderNumber !== 'number' || !Number.isInteger(orderNumber)) return null
  if (orderNumber < 1 || orderNumber > 999_999_999) return null
  const orderLineId = text(b.orderLineId, 64)
  const variantId = text(b.variantId, 64)
  if (!orderLineId || !LINE_ID.test(orderLineId) || !variantId || !LINE_ID.test(variantId)) {
    return null
  }
  if (typeof quantity !== 'number' || !Number.isInteger(quantity)) return null
  if (quantity < 1 || quantity > 10_000) return null
  if (wantedPickup !== 'courier' && wantedPickup !== 'customer') return null
  const addressId = b.addressId === null ? null : text(b.addressId, 64)
  if (addressId !== null && !LINE_ID.test(addressId)) return null
  if (b.addressId !== null && addressId === null) return null
  return { orderNumber, orderLineId, quantity, variantId, wantedPickup, addressId }
}

const MAX_LINKS = 3

/** The posted body as `WarrantyInput`, or null. */
export function warrantyRequestInput(body: unknown): WarrantyInput | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const { orderNumber, problem, wantedPickup } = b
  if (typeof orderNumber !== 'number' || !Number.isInteger(orderNumber)) return null
  if (orderNumber < 1 || orderNumber > 999_999_999) return null
  const orderLineId = text(b.orderLineId, 64)
  if (!orderLineId || !LINE_ID.test(orderLineId)) return null
  if (!WARRANTY_PROBLEMS.some((p) => p === problem)) return null
  const note = text(b.note, 5000)
  const serialNumber = text(b.serialNumber, 200)
  if (note === null || serialNumber === null) return null
  if (wantedPickup !== 'courier' && wantedPickup !== 'customer') return null
  const addressId = b.addressId === null ? null : text(b.addressId, 64)
  if (addressId !== null && !LINE_ID.test(addressId)) return null
  if (b.addressId !== null && addressId === null) return null
  const videoUrl = b.videoUrl === null ? null : text(b.videoUrl, 2048)
  if (b.videoUrl !== null && !videoUrl) return null
  const list = (v: unknown, max: number, size: number): string[] | null => {
    if (!Array.isArray(v) || v.length > max) return null
    const out: string[] = []
    for (const x of v as unknown[]) {
      const t = text(x, size)
      if (!t) return null
      out.push(t)
    }
    return out
  }
  const photos = list(b.photos, MAX_PHOTOS, 2048)
  const links = list(b.links, MAX_LINKS, 2048)
  if (!photos || !links) return null
  return {
    orderNumber,
    orderLineId,
    problem: problem as WarrantyInput['problem'],
    note,
    photos,
    videoUrl,
    links,
    serialNumber,
    wantedPickup,
    addressId,
  }
}

/** A big claim video's type and size, for its upload ticket (`startClaimVideoAction`), or null. */
export function claimVideoInput(body: unknown): { type: string; size: number } | null {
  if (!body || typeof body !== 'object') return null
  const { type, size } = body as Record<string, unknown>
  const t = text(type, 100)
  if (!t || typeof size !== 'number' || !Number.isInteger(size) || size < 1) return null
  return { type: t, size }
}

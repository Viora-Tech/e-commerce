import type { ReturnRequestInput } from './aftercare-submit'

/*
 * The return request the Rust storefront's account form posts as JSON
 * (`/theme-actions/return-request`, `apps/storefront-rs/src/pages/render/account/return_form.js`),
 * read into the input React's form hands `submitReturnAction`. Only the shape is checked here;
 * `sendReturnRequest` and `requestReturn` check every rule (the order, the window, the reasons,
 * the quantities, the photos) as they do for React's form.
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

/** SOURCE OF TRUTH: findTrackingNumber, answerShape — WHAT: finds ShipGlobal's number in an order/add answer wherever it is, and describes an answer by its key names when it has none / WHY: the docs show no answer for order/add, and a live booking came back with no number where we looked (21 Dec 2026) / WHERE: booking.ts */

/** "SG32607086295274": the docs' tracking numbers are SG and 13 or 14 digits. */
const NUMBER = /^SG\d{8,20}$/i
const NUMBER_IN_TEXT = /\bSG\d{8,20}\b/gi
/** Under a tracking key any code of letters then digits is taken; a bare number is an id. */
const CODE = /^[A-Z]{2,}[A-Z0-9-]*\d{3,}[A-Z0-9-]*$/i
const TRACKING_KEY = /^(order_?)?(tracking|awb)(_?(no|num|number|code|id))?$/i
/** Fields we sent that an answer may echo, and people's details: never a tracking number. */
const NOT_OURS = /^(order_?reference|invoice|customer|vendor|package|address)/i
const ORDER_ID_KEY = /^(vendor_?)?order_?id$|^id$/i
const MAX_DEPTH = 6
const MAX_FIELDS = 30

type Leaf = { path: string; key: string; value: unknown }

/** Every value in an answer with its path; `items[]` for a list. */
function leaves(value: unknown, path = '', key = '', depth = 0): Leaf[] {
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) {
    return path ? [{ path, key, value }] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((v) => leaves(v, `${path}[]`, key, depth + 1))
  }
  return Object.entries(value).flatMap(([k, v]) =>
    leaves(v, path ? `${path}.${k}` : k, k, depth + 1),
  )
}

/** The text values we sent, flat: an answer that repeats one says nothing new. */
const sentValues = (sent: Record<string, unknown>): Set<string> =>
  new Set(
    leaves(sent)
      .map((l) => String(l.value ?? '').trim())
      .filter(Boolean),
  )

/**
 * ShipGlobal's number in an order/add answer: under a tracking key first, then any text that
 * holds exactly one number of its format. Null when there is none, or two that differ.
 */
export function findTrackingNumber(answer: unknown, sent: Record<string, unknown>): string | null {
  const ours = sentValues(sent)
  const texts = leaves(answer).flatMap((l) => {
    const value = typeof l.value === 'string' ? l.value.trim() : ''
    return value && !ours.has(value) && !NOT_OURS.test(l.key) ? [{ ...l, value }] : []
  })
  const named = texts.filter((l) => TRACKING_KEY.test(l.key))
  const known = named.find((l) => NUMBER.test(l.value)) ?? named.find((l) => CODE.test(l.value))
  if (known) return known.value
  const anywhere = new Set(
    texts
      .flatMap((l) => l.value.match(NUMBER_IN_TEXT) ?? [])
      .map((n) => n.toUpperCase())
      .filter((n) => !ours.has(n)),
  )
  return anywhere.size === 1 ? ([...anywhere][0] ?? null) : null
}

/** The courier's own sentence without anything about the shopper. */
export function withoutPersonalData(text: string, sent: Record<string, unknown>): string {
  let out = text
  const personal = Object.entries(sent)
    .filter(([k, v]) => /^customer_/.test(k) && typeof v === 'string' && v.trim().length > 2)
    .map(([, v]) => String(v).trim())
    .sort((a, b) => b.length - a.length)
  for (const value of personal) out = out.split(value).join('…')
  return (
    out
      .replace(/[^\s@,;]+@[^\s@,;]+/g, '…')
      // A phone number goes; the digits of a tracking number (after its SG) stay.
      .replace(/(?<![A-Za-z\d])\+?\d[\d\s()-]{6,}\d/g, '…')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
  )
}

export type AnswerShape = { said: string; fields: string; orderId: string | null }

/** What came back, safe to show and to log: its message, key names and order id, no values. */
export function answerShape(answer: unknown, sent: Record<string, unknown>): AnswerShape {
  const all = leaves(answer)
  const ours = sentValues(sent)
  const top = (answer ?? {}) as Record<string, unknown>
  const said = [top.error, top.msg, top.message].find((v) => typeof v === 'string' && v.trim())
  const id = all.find(
    (l) =>
      ORDER_ID_KEY.test(l.key) &&
      // An item's or the shopper's id is not the order's.
      !/item|customer|product/i.test(l.path) &&
      /^[\w-]{1,40}$/.test(String(l.value ?? '')) &&
      !ours.has(String(l.value)),
  )
  const fields = [...new Set(all.map((l) => l.path))]
    .filter((p) => /^[\w.[\]-]{1,80}$/.test(p))
    .slice(0, MAX_FIELDS)
    .join(', ')
  return {
    said: typeof said === 'string' ? withoutPersonalData(said, sent) : '',
    fields,
    orderId: id ? String(id.value) : null,
  }
}

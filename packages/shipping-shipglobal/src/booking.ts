/** SOURCE OF TRUTH: bookWithShipglobal, takeBackSavedOrder — WHAT: ShipGlobal's booking: save the order (order/add), then pay for its label (getLabel), continuing an order saved by an earlier try / WHY: with an empty wallet the first call works and the second fails; the next click must pay for that same order, never add a second one or pay twice (live shop, 21 Dec 2026) / WHERE: ShipglobalProvider.createShipment and cancelSavedOrder; core shipping/saved-order.ts remembers */
import { createHash } from 'node:crypto'
import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  type SavedCourierOrder,
} from '@commerce/shipping'
import type { Answer, LabelResponse, TrackingResponse } from './answers'
import {
  maybeSavedError,
  noNumberError,
  orderExistsError,
  savedOrderError,
} from './booking-messages'
import { SHIPGLOBAL_TRACKING_PAGE } from './client'
import { answerShape, findTrackingNumber, withoutPersonalData } from './tracking-number'

/** One vendor-API call (`ShipglobalProvider.call`): throws a CourierError for any refusal. */
export type ShipglobalCall = <T extends Answer>(
  path: string,
  body: unknown,
  timeoutMs?: number,
) => Promise<T>

/** What order/add is sent; only the fields the booking itself reads are named. */
type OrderPayload = Record<string, unknown> & { invoice_no: string; invoice_date: string }

const BOOKING_TIMEOUT_MS = 30_000
const SHORT_WALLET = /wallet|balance|insufficient|recharge|low fund|not enough/i
const TAKEN = /already|exist|duplicate|unique|taken/i
const NUMBER_FIELD = /invoice|reference|order/i
const CANCELLED = /\bcancell?ed\b/i
/** The first scan code; an unpaid order may have it. Any later one needs a paid label. */
const ONLY_CREATED = 'SGE_001'
/** Codes from before the courier has the parcel in hand (docs, "Status codes"). */
const NOT_COLLECTED = /^SGE_(00\d|10[1-3])$/

/** Same parcel, same hash; the invoice date moves every day and changes nothing we pay for. */
function detailsOf(payload: OrderPayload): string {
  const { invoice_date: _, ...kept } = payload
  return createHash('sha256').update(JSON.stringify(kept)).digest('hex')
}

const saidOf = (error: unknown, payload: Record<string, unknown>) =>
  withoutPersonalData(
    (error instanceof Error ? error.message : '').replace(/^ShipGlobal: /, ''),
    payload,
  )

type Standing = 'cancelled' | 'unknown' | 'paid' | 'collected'

/**
 * How a saved order stands at ShipGlobal, from tracking, which costs nothing.
 * VERIFY: the docs do not say what tracking answers for an order not paid yet; no scan, only
 * SGE_001 or a refusal is read as "unknown", never as "unpaid".
 */
async function standingOf(call: ShipglobalCall, number: string): Promise<Standing> {
  let data: TrackingResponse
  try {
    data = await call<TrackingResponse>('/apiv1/tools/tracking', { tracking: number })
  } catch (error) {
    const said = error instanceof CourierError && error.kind === 'rejected' ? error.message : ''
    return CANCELLED.test(said) ? 'cancelled' : 'unknown'
  }
  const scans = data.data?.awbEvents ?? []
  if (CANCELLED.test(data.data?.awbInfo?.status ?? '')) return 'cancelled'
  if (scans.some((e) => /^(order|shipment)?\s*cancell?ed\b/i.test(e.awb_history_comment ?? ''))) {
    return 'cancelled'
  }
  const codes = scans.map((e) => (e.awb_event_code ?? '').trim().toUpperCase()).filter(Boolean)
  if (codes.some((c) => !NOT_COLLECTED.test(c))) return 'collected'
  return codes.some((c) => c !== ONLY_CREATED) ? 'paid' : 'unknown'
}

export async function bookWithShipglobal(
  call: ShipglobalCall,
  input: CreateShipmentInput,
  payload: OrderPayload,
): Promise<CreateShipmentResult> {
  const details = detailsOf(payload)
  const save = async (order: SavedCourierOrder) => input.saveOrder?.(order)
  const forget = async (number: string) => input.forgetOrder?.(number)

  /** Cancel at ShipGlobal; it gives back what was paid. Throws when it did not cancel. */
  const cancel = async (number: string) => {
    try {
      // "Order Already Cancelled" answers success too.
      await call<Answer>('/apiv1/order/cancelRefundOrder', { tracking: number }, BOOKING_TIMEOUT_MS)
    } catch (error) {
      throw savedOrderError('not_cancelled', number, { said: saidOf(error, payload), cause: error })
    }
    await forget(number)
  }

  /** Pay for a saved order's label. Null: ShipGlobal says that order is cancelled. */
  const pay = async (number: string): Promise<CreateShipmentResult | null> => {
    // Before the call, not after: an answer that never comes must not look like "unpaid".
    await save({ number, details, payment: 'unclear' })
    let label: LabelResponse
    try {
      label = await call<LabelResponse>(
        '/apiv1/order/getLabel',
        { tracking: number, label: true },
        BOOKING_TIMEOUT_MS,
      )
    } catch (error) {
      const said = saidOf(error, payload)
      const kind = error instanceof CourierError ? error.kind : 'unavailable'
      const short = SHORT_WALLET.test(said)
      if (!short && kind !== 'rejected' && kind !== 'auth' && kind !== 'rate_limited') {
        throw savedOrderError('unclear', number, { cause: error })
      }
      if (kind === 'rejected' && CANCELLED.test(said)) {
        await forget(number)
        return null
      }
      await save({ number, details, payment: 'unpaid' })
      throw savedOrderError(short ? 'add_money' : 'label_refused', number, { said, cause: error })
    }
    const pdf = label.label?.trim()
    return {
      waybill: number,
      providerRef: number,
      trackingUrl: SHIPGLOBAL_TRACKING_PAGE,
      ...(pdf ? { documents: [{ kind: 'label' as const, pdfBase64: pdf }] } : {}),
    }
  }

  /** An order saved with exactly these details: finish it. Null: it is gone, add a new one. */
  const continueSaved = async (saved: SavedCourierOrder): Promise<CreateShipmentResult | null> => {
    const { number } = saved
    const standing = await standingOf(call, number)
    if (standing === 'cancelled') {
      await forget(number)
      return null
    }
    if (standing !== 'unknown') {
      return {
        waybill: number,
        providerRef: number,
        trackingUrl: SHIPGLOBAL_TRACKING_PAGE,
        bookingNote: `${number} was already paid on ShipGlobal, so it was not paid for again. Print its label from your ShipGlobal panel.`,
      }
    }
    if (saved.payment === 'unpaid') return pay(number)
    if (saved.payment === 'asked') {
      await cancel(number)
      return null
    }
    await save({ ...saved, payment: 'asked' })
    throw savedOrderError('will_replace', number)
  }

  /** An order saved with other details: it must be gone before a new one is added. */
  const dropSaved = async (saved: SavedCourierOrder): Promise<void> => {
    const { number } = saved
    const standing = await standingOf(call, number)
    if (standing === 'cancelled') return forget(number)
    if (standing === 'collected') throw savedOrderError('on_its_way', number)
    if (standing === 'paid' && saved.payment !== 'asked') {
      await save({ ...saved, payment: 'asked' })
      throw savedOrderError('paid_before', number)
    }
    await cancel(number)
  }

  const saved = input.savedOrders ?? []
  const same = saved.find((s) => s.details === details)
  let replaced: string | null = null
  for (const old of saved) {
    if (old === same) continue
    await dropSaved(old)
    replaced = old.number
  }
  if (same) {
    const done = await continueSaved(same)
    if (done) return done
    replaced = same.number
  }

  const number = await addOrder(call, payload, replaced)
  const done = await pay(number)
  if (done) return done
  throw savedOrderError('label_refused', number, { said: 'Order cancelled' })
}

/** order/add: the new order's number, or a sentence that says what to do without one. */
async function addOrder(
  call: ShipglobalCall,
  payload: OrderPayload,
  replaced: string | null,
): Promise<string> {
  let added: Answer
  try {
    added = await call<Answer>('/apiv1/order/add', payload, BOOKING_TIMEOUT_MS)
  } catch (error) {
    if (!(error instanceof CourierError)) throw error
    if (error.kind === 'timeout' || error.kind === 'bad_response') {
      throw maybeSavedError(payload.invoice_no, error)
    }
    const said = saidOf(error, payload)
    if (error.kind === 'rejected' && TAKEN.test(said) && NUMBER_FIELD.test(said)) {
      throw orderExistsError(payload.invoice_no, said, replaced, error)
    }
    throw error
  }
  const number = findTrackingNumber(added, payload)
  if (number) return number
  throw noNumberError(payload.invoice_no, answerShape(added, payload))
}

/** The order was cancelled in the shop: cancel what ShipGlobal saved for it, unless it is paid. */
export async function takeBackSavedOrder(
  call: ShipglobalCall,
  saved: SavedCourierOrder,
): Promise<'cancelled' | 'paid'> {
  const standing = await standingOf(call, saved.number)
  if (standing === 'cancelled') return 'cancelled'
  if (standing !== 'unknown') return 'paid'
  await call<Answer>('/apiv1/order/cancelRefundOrder', { tracking: saved.number })
  return 'cancelled'
}

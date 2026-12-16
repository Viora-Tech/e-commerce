/**
 * Delhivery's serviceability answer, and the transit-time (`/api/dc/expected_tat`) and invoice
 * charges (`/api/kinko/v1/invoice/charges/.json`) calls behind a rate quote, read in our terms.
 * The adapter (delhivery.ts) owns the serviceability call itself.
 */

import {
  COURIER_TIMEOUT_MS,
  courierFetch,
  courierJson,
  type RateCharge,
  type RateOption,
  type RateQuery,
} from '@commerce/shipping'
import type { DelhiveryWire } from './label-pickup'

/** One delivery centre on a PIN code; `e` is when it stopped serving it (blank: current). */
type DeliveryCentre = { code?: string; cn?: string; s?: string; e?: string }

type PostalCode = {
  pin?: number
  /** "Y" / "N" - cash on delivery. */
  cod?: string
  /** "Y" / "N" - prepaid accepted. */
  pre_paid?: string
  /** "Embargo" when Delhivery has stopped taking parcels there (cod and pre_paid still "Y"). */
  remarks?: string
  center?: DeliveryCentre[]
}

/**
 * True when Delhivery lists the PIN code but is not taking parcels there: its remarks say
 * "Embargo", or the current delivery centre is "NSZ" (no service zone) or has no centre code.
 * Those answers still say cod "Y" and pre_paid "Y", so reading only the flags offered Delhivery
 * for PIN 682301 and it refused the booking twice (order #2503, 27 Nov 2026).
 */
export function delhiveryEmbargoed(entry: PostalCode): boolean {
  if (typeof entry.remarks === 'string' && /embargo/i.test(entry.remarks)) return true
  const centres = Array.isArray(entry.center) ? entry.center : []
  if (!centres.length) return false
  const open = centres.filter((c) => !(typeof c.e === 'string' && c.e.trim()))
  const current = open.length ? open : centres.slice(-1)
  return current.some(
    (c) =>
      (typeof c.cn === 'string' && c.cn.trim().toUpperCase() === 'NSZ') ||
      !(typeof c.code === 'string' && c.code.trim()),
  )
}

export type ServiceabilityResponse = { delivery_codes?: Array<{ postal_code?: PostalCode }> }

type TatResponse = { success?: boolean; data?: { tat?: number } }

/**
 * Invoice charges: an array with one row; `total_amount` is rupees including tax. The
 * itemised `charge_*` fields, `gross_amount`, `tax_data` and `charged_weight` are read when
 * present and skipped when not: Delhivery does not publish this response's schema.
 */
type ChargesRow = {
  total_amount?: number | string
  gross_amount?: number | string
  charged_weight?: number | string
  tax_data?: Record<string, unknown>
  [charge: `charge_${string}`]: number | string | undefined
}
type ChargesResponse = ChargesRow[] | ChargesRow

/** Delhivery's charge codes we can name; anything else priced is summed as "other". */
const CHARGE_KINDS: Record<string, RateCharge['kind']> = {
  charge_DL: 'freight',
  charge_COD: 'cod',
  charge_FSC: 'fuel',
  charge_RTO: 'rto',
  charge_INS: 'insurance',
}

export const MODES = [
  { id: 'S', label: 'Surface' },
  { id: 'E', label: 'Express' },
] as const

const toPaise = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}

export const isYes = (value: string | undefined): boolean =>
  typeof value === 'string' && value.trim().toUpperCase() === 'Y'

/** The itemised lines of one charges row, in a fixed order, priced lines only. */
function delhiveryCharges(row: ChargesRow): RateCharge[] {
  const byKind = new Map<RateCharge['kind'], number>()
  for (const [key, value] of Object.entries(row)) {
    if (!key.startsWith('charge_')) continue
    const paise = toPaise(value)
    if (!paise) continue
    const kind = CHARGE_KINDS[key] ?? 'other'
    byKind.set(kind, (byKind.get(kind) ?? 0) + paise)
  }
  const tax = row.tax_data
    ? Object.values(row.tax_data).reduce<number>((sum, v) => sum + toPaise(v), 0)
    : toPaise(row.total_amount) - toPaise(row.gross_amount)
  if (tax > 0 && byKind.size > 0) byKind.set('gst', tax)
  const order: RateCharge['kind'][] = ['freight', 'fuel', 'cod', 'insurance', 'rto', 'other', 'gst']
  return order.flatMap((kind) => {
    const pricePaise = byKind.get(kind)
    return pricePaise ? [{ kind, pricePaise }] : []
  })
}

/**
 * Expected transit days, or null when Delhivery will not say. Never throws:
 * a thrown error here would turn a perfectly good serviceability answer
 * into "could not check right now".
 */
export async function delhiveryTransitDays(
  wire: DelhiveryWire,
  origin: string,
  destination: string,
  mode: 'S' | 'E',
): Promise<number | null> {
  const q = new URLSearchParams({
    origin_pin: origin,
    destination_pin: destination,
    /* pdt=B2C is fixed. B2B quotes faster - Sonipat to Kochi is 5 days rather
       than 11 - but it is business freight with different pricing and terms,
       and putting those numbers on a consumer product page is a promise the
       shipment cannot keep. mot is the merchant's choice: surface and
       express differ by five days to Kochi. */
    mot: mode,
    pdt: 'B2C',
  })
  try {
    const res = await wire.lookupFetch(`${wire.baseUrl}/api/dc/expected_tat?${q}`, {
      headers: wire.headers(),
      signal: AbortSignal.timeout(COURIER_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const body = (await res.json()) as TatResponse
    const tat = body?.data?.tat
    /* Positive integers only. A zero would claim same-day delivery across
       the country, and a negative or fractional value is a shape change we
       should decline rather than round. */
    if (typeof tat !== 'number' || !Number.isFinite(tat) || tat < 1) return null
    return Math.ceil(tat)
  } catch {
    return null
  }
}

/** One mode's price (Invoice charges API) with its transit days; null when Delhivery gives no
 *  usable number. */
export async function quoteDelhiveryMode(
  wire: DelhiveryWire,
  query: RateQuery,
  mode: 'S' | 'E',
): Promise<RateOption | null> {
  const cod = query.paymentMode === 'cod'
  const q = new URLSearchParams({
    md: mode,
    ss: 'Delivered',
    o_pin: query.originPincode,
    d_pin: query.destinationPincode,
    cgm: String(Math.max(1, Math.round(query.weightGrams))),
    pt: cod ? 'COD' : 'Pre-paid',
    cod: cod ? (query.declaredValuePaise / 100).toFixed(2) : '0',
  })
  const charges = async () => {
    const res = await courierFetch(
      wire.id,
      `${wire.baseUrl}/api/kinko/v1/invoice/charges/.json?${q}`,
      { headers: wire.headers(), fetchImpl: wire.lookupFetch },
    )
    return courierJson<ChargesResponse>(wire.id, res)
  }
  const [data, days] = await Promise.all([
    charges(),
    delhiveryTransitDays(wire, query.originPincode, query.destinationPincode, mode),
  ])
  const row = Array.isArray(data) ? data[0] : data
  const pricePaise = toPaise(row?.total_amount)
  if (!row || !pricePaise) return null
  const weight = Number(row.charged_weight)
  return {
    serviceId: mode,
    serviceLabel: MODES.find((m) => m.id === mode)?.label ?? mode,
    carrier: null,
    pricePaise,
    minTransitDays: days,
    maxTransitDays: days,
    codAvailable: null,
    charges: delhiveryCharges(row),
    chargeableWeightGrams: Number.isFinite(weight) && weight > 0 ? Math.round(weight) : null,
  }
}

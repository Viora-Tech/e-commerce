/**
 * RapidShyp adapter - an Indian multi-courier aggregator (rapidshyp.com),
 * same shape of integration as Shiprocket: one account, many underlying
 * couriers, a single "serviceability" call answers both "can you deliver
 * here" and "what would it cost".
 *
 * RapidShyp's docs site (docs.rapidshyp.com) renders as a client-side app
 * shell that this environment could not fetch when packages/shipping-rapidshyp
 * first shipped (#163) - only the three endpoints below were readable then.
 * The full docs were later saved to a local file and read end to end; every
 * endpoint this file calls is confirmed against that text (request/response
 * shapes and sample payloads, not a live account). Base URL
 * `https://api.rapidshyp.com`, header `rapidshyp-token: <API key>` (a static
 * per-account key from the RapidShyp dashboard, not a login/session token
 * like Shiprocket's - so there is no token-refresh cycle here).
 *
 * VERIFIED AGAINST DOCS (docs.rapidshyp.com/docs/DocumentationSidebar/...):
 *
 *   POST /rapidshyp/apis/v1/serviceabilty_check   rate + ETA per courier; `is_return` flag
 *        for return-leg serviceability (.../Pincode%20Serviceability%20API/...)
 *   POST /rapidshyp/apis/v1/wrapper                create order + assign AWB + label + pickup,
 *        one call, one fully-specified response shape (.../Wrapper/B2C%20Wrapper%20API)
 *   POST /rapidshyp/apis/v1/assign_awb              assign/reassign AWB by shipment id
 *        (.../Forward%20B2C/Shipments/POST%20Assign%20AWB)
 *   POST /rapidshyp/apis/v1/schedule_pickup         schedule pickup for one shipment+AWB
 *        (.../Forward%20B2C/Shipments/POST%20Schedule%20Pickup)
 *   GET  /rapidshyp/apis/v1/generate_label          label PDF by shipment id
 *        (.../Forward%20B2C/Shipments/GET%20Label%20PDF)
 *   POST /rapidshyp/apis/v1/cancel_order            cancel by RapidShyp's own order id
 *        (.../Forward%20B2C/Orders/POST%20Cancel%20Order)
 *   POST /rapidshyp/apis/v1/de_allocate_shipment    free an AWB, by order id + shipment id
 *        (.../Forward%20B2C/Shipments/POST%20De-allocate%20Shipment, read 12 Dec 2026)
 *   POST /rapidshyp/apis/v1/track_order             B2C tracking by AWB or order id
 *        (.../Tracking/B2C%20Tracking%20API)
 *   POST /rapidshyp/apis/v1/ndr/action              reattempt / return a pending NDR
 *        (.../Forward%20B2C/Shipments/POST%20NDR%20Action)
 *   POST /rapidshyp/apis/v1/create_return           create a return (reverse) order
 *        (.../Return%20API/POST%20Create%20Return%20Order)
 *   POST /rapidshyp/apis/v1/return_schedule_pickup  assign a reverse-pickup courier + AWB
 *        (.../Return%20API/POST%20Schedule%20Pickup)
 *   GET  /rapidshyp/apis/v1/fetch_pickup_location   list registered pickup locations
 *        (.../Pickup%20Location/GET%20Pickup%20Location)
 *   POST /rapidshyp/apis/v1/create/pickup_location  register a new pickup location
 *        (.../Pickup%20Location/POST%20Create%20Pickup%20Location)
 *
 * HOW createShipment BOOKS, AND ORDER IDS: see `./booking`.
 *
 * APPROVE ORDER (`/approve_orders`): called only when booking a picked courier and
 * `create_order` gave no shipment id; RapidShyp support says its answer carries the id
 * (16 Nov 2026). See `./booking`.
 *
 * DE-ALLOCATE SHIPMENT (`/de_allocate_shipment`, body `{ orderId, shipmentId }`): `cancel()`
 * frees a shipment's AWB with it before `cancel_order`, since RapidShyp refuses to cancel an
 * order that still has an AWB at the courier (order 2576, 12 Dec 2026). See `./cancel`.
 *
 * NOT IMPLEMENTED:
 *  - Webhooks: no webhook payload or signature scheme is documented anywhere
 *    in RapidShyp's docs. `track()` is real and confirmed, so the tracking
 *    job's regular poll (packages/core/src/shipping - `listOpenShipments`)
 *    is how this store learns about scans; there is no `parseWebhook` here.
 *  - Wallet balance: no endpoint documented (every page of the docs sitemap re-checked 13 Dec
 *    2026). A booking refused for the wallet is read from RapidShyp's remark instead
 *    (`./wallet`); the Shipments wallet strip stays manual for RapidShyp.
 *  - `actualCharge` (the billed charge read back after booking, 2 Dec 2026): no API gives it.
 *    Get Order Info's `shipping_charges` / `cod_charges` are the order's own amounts we sent,
 *    and GET Shipment Details (`/session/shipment/fetch_shipment_details_with_shipmetId`) is a
 *    panel-session endpoint (Bearer login token, not the API key) with no freight field either.
 *    The merchant still types RapidShyp's wallet figure in Profit.
 *  - Update Pickup Location: the docs page for it is a literal "Coming
 *    Soon....." placeholder.
 */

import {
  type CancelRef,
  COURIER_TIMEOUT_MS,
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  type CredentialCheck,
  courierBaseUrlProblem,
  courierFetch,
  courierJson,
  courierLookupFetch,
  isValidPincode,
  type NdrActionInput,
  type NdrActionResult,
  openCourierConnections,
  type ProviderField,
  type PushOrderResult,
  type RateOption,
  type RateQuery,
  type RateQuote,
  type ReturnPickupInput,
  type SchedulePickupInput,
  type SchedulePickupResult,
  type Serviceability,
  type ServiceabilityQuery,
  type ShippingLabelDocument,
  type ShippingProvider,
  type ShippingProviderFactory,
  type Tracking,
} from '@commerce/shipping'
import { type BookingCalls, bookRapidshypShipment } from './booking'
import { cancelRapidshypShipment } from './cancel'
import { RAPIDSHYP_CAPABILITIES } from './client'
import { eddDaysFromToday } from './edd'
import type { AssignedAwb } from './finish'
import { type LabelRead, type LabelResponse, readLabel } from './label'
import { packageDetails } from './package'
import { scheduleRapidshypPickups } from './pickup'
import { explainRapidshypRemark, rapidshypRefusal } from './remarks'
import {
  type FoundShipment,
  foundShipment,
  rapidshypTracking,
  shipmentForAwb,
  type TrackOrderResponse,
} from './track'
import { parcelItem } from './weight'

export const RAPIDSHYP_BASE_URL = 'https://api.rapidshyp.com'

/**
 * Pauses before asking Label PDF again when it gave no label yet: three asks in about 4.5 s, so
 * a label RapidShyp is still making (a fresh booking, Amazon Shipping) is caught on Print label.
 */
export const LABEL_RETRY_WAITS_MS = [1500, 3000] as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A PDF starts `%PDF` (an S3 error page is XML). */
const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46

export type RapidshypConfig = {
  /** Static per-account key from the RapidShyp dashboard (Settings > API), sent as
   *  the `rapidshyp-token` header on every call - no login step, unlike Shiprocket. */
  apiKey: string
  /** `storeName` on `create_order`/`cancel_order`; RapidShyp's docs say to use
   *  the literal string "DEFAULT" for a single sales channel. */
  storeName: string
  /** Registered pickup location name, exactly as on the RapidShyp dashboard. */
  pickupAddressName: string
  originPincode: string
  baseUrl?: string | undefined
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch | undefined
  /** Injected for tests: the pause between shipment id lookups (`./booking`) and label asks. */
  wait?: ((ms: number) => Promise<void>) | undefined
}

type ServiceableCourier = {
  courier_code?: string
  courier_name?: string
  parent_courier_name?: string
  total_freight?: number | string
  edd?: string
  epd?: string
  min_weight?: number | string
  max_weight?: number | string
}

type ServiceabilityResponse = {
  status?: boolean
  remark?: string
  serviceable_courier_list?: ServiceableCourier[]
}

type AssignAwbResponse = {
  status?: string
  remarks?: string
  shipment_id?: string
  order_id?: string
  awb?: string
  courier_code?: string
  courier_name?: string
  /** The weight RapidShyp booked; unit not documented (sample 2433.399), see `./weight`. */
  applied_weight?: number | string | null
}

type SchedulePickupResponse = {
  status?: string
  remarks?: string
  shipmentId?: string
  orderId?: string
  awb?: string
  courierCode?: string
  courierName?: string
}

type NdrActionResponse = { status?: string; remarks?: string }

type ReturnOrderResponse = {
  status?: string
  remark?: string
  order_id?: string
  shipment?: Array<{ shipment_id?: string }>
}

type ReturnScheduleResponse = {
  status?: string
  remarks?: string
  shipmentId?: string
  orderId?: string
  awb?: string
  courierCode?: string
}

type PickupLocation = {
  pickup_name?: string
  contact_name?: string
  contact_number?: string
  contact_email?: string
  pickup_address_1?: string
  pickup_address_2?: string
  city?: string
  state?: string
  pin_code?: string
  country?: string
  status?: string
  is_rto_address_same?: boolean
}

export class RapidshypProvider implements ShippingProvider {
  readonly id = 'rapidshyp'
  readonly label = 'RapidShyp'
  /**
   * `total_freight` is not what the wallet takes for the booking: ₹141.63 quoted, ₹74.47 taken
   * on order #2088 (22 Nov 2026). Its docs give no breakdown of that figure and no API for a
   * booked shipment's charge, so the quote is never saved as the courier charge.
   */
  readonly quoteIsCharge = false
  /** Its pickups go per shipment (`./pickup`): never joined to one already booked. */
  readonly pickupPerParcel = true

  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  /** Serviceability only, never a booking, cancel or pickup (`courierLookupFetch`). */
  private readonly lookupFetch: typeof fetch
  /**
   * Serviceability calls in flight, by request body. Checkout asks prepaid rates, COD rates and
   * serviceability at once, and each of those used to post the same body again: six calls, two
   * of them one after the other, about 1.8–2 s in all (#1524). Identical asks now share one call.
   */
  private readonly inflight = new Map<string, Promise<ServiceableCourier[]>>()

  constructor(private readonly config: RapidshypConfig) {
    this.baseUrl = (config.baseUrl || RAPIDSHYP_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = config.fetchImpl ?? fetch
    this.lookupFetch = config.fetchImpl ?? courierLookupFetch
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'rapidshyp-token': this.config.apiKey,
    }
  }

  private async postJson<T>(path: string, body: unknown, fetchImpl = this.fetchImpl): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      fetchImpl,
      timeoutMs: COURIER_TIMEOUT_MS,
    }).catch((error: unknown) => {
      throw this.explained(error)
    })
    return courierJson<T>(this.id, res)
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      headers: this.headers(),
      fetchImpl: this.fetchImpl,
      timeoutMs: COURIER_TIMEOUT_MS,
    }).catch((error: unknown) => {
      throw this.explained(error)
    })
    return courierJson<T>(this.id, res)
  }

  /**
   * A 4xx refusal whose remark we know ("Invalid store name") becomes a refusal in the
   * merchant's words, RapidShyp's own at the end in brackets. Anything else passes as it was.
   */
  private explained(error: unknown): unknown {
    if (!(error instanceof CourierError) || !error.reason) return error
    if (!explainRapidshypRemark(error.reason)) return error
    return new CourierError('rejected', this.id, rapidshypRefusal('', error.reason), {
      status: error.status,
      reason: error.reason,
      cause: error,
    })
  }

  /** Shared by checkServiceability, quoteRate, quoteOptions and createReturnPickup -
   *  one call answers all four (`is_return` switches to the return-leg network). */
  private async serviceability(query: {
    originPincode: string
    destinationPincode: string
    weightGrams?: number | null | undefined
    declaredValue?: number | undefined
    cod?: boolean | undefined
    isReturn?: boolean | undefined
  }): Promise<ServiceableCourier[]> {
    const weightKg = Math.max((query.weightGrams ?? 500) / 1000, 0.01)
    const body = {
      Pickup_pincode: query.originPincode,
      Delivery_pincode: query.destinationPincode,
      cod: Boolean(query.cod),
      // Whole rupees, so checkout's serviceability and rate asks post the same body.
      total_order_value: Math.round(query.declaredValue ?? 0),
      weight: weightKg,
      ...(query.isReturn ? { is_return: true } : {}),
    }
    const key = JSON.stringify(body)
    const running = this.inflight.get(key)
    if (running) return running
    const call = this.postJson<ServiceabilityResponse>(
      '/rapidshyp/apis/v1/serviceabilty_check',
      body,
      this.lookupFetch,
    )
      .then((data) => data.serviceable_courier_list ?? [])
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, call)
    return call
  }

  /** A checkout quote asks twice at once: the prepaid list and the COD list. */
  async openConnections(): Promise<void> {
    await openCourierConnections(this.baseUrl, 2)
  }

  async checkServiceability(query: ServiceabilityQuery): Promise<Serviceability> {
    const ask = (cod: boolean) =>
      this.serviceability({
        originPincode: query.originPincode,
        destinationPincode: query.destinationPincode,
        weightGrams: query.weightGrams,
        declaredValue: query.declaredValue ?? undefined,
        cod,
      })
    /* RapidShyp's serviceability response has no per-courier COD flag in the
       documented fields; a second call with cod:true is the only confirmed
       way to learn COD availability, so this checks it as a real call rather
       than guessing. Both run at once (they used to run one after the other). */
    const [couriers, cod] = await Promise.all([
      ask(false),
      ask(true).then(
        (list) => ({ ok: true as const, list }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
    ])
    if (couriers.length === 0) {
      return {
        provider: this.id,
        serviceable: false,
        codAvailable: false,
        prepaidAvailable: false,
        minTransitDays: null,
        maxTransitDays: null,
        reason: 'No RapidShyp courier services this route.',
      }
    }
    if (!cod.ok) throw cod.error
    const codCouriers = cod.list
    const days = couriers.map((c) => eddDaysFromToday(c.edd)).filter((n): n is number => n !== null)
    return {
      provider: this.id,
      serviceable: true,
      codAvailable: codCouriers.length > 0,
      prepaidAvailable: true,
      minTransitDays: days.length ? Math.min(...days) : null,
      maxTransitDays: days.length ? Math.max(...days) : null,
      reason: null,
    }
  }

  /** The cheapest serviceable courier's price - one number for checkout's
   *  carrier-calculated-rate slot. */
  async quoteRate(query: RateQuery): Promise<RateQuote | null> {
    const couriers = await this.serviceability({
      originPincode: query.originPincode,
      destinationPincode: query.destinationPincode,
      weightGrams: query.weightGrams,
      declaredValue: query.declaredValuePaise ? query.declaredValuePaise / 100 : undefined,
      cod: query.paymentMode === 'cod',
    })
    if (couriers.length === 0) return null
    const cheapest = couriers.reduce((min, c) => {
      const price = Number(c.total_freight)
      const minPrice = Number(min.total_freight)
      return Number.isFinite(price) && (!Number.isFinite(minPrice) || price < minPrice) ? c : min
    })
    const price = Number(cheapest.total_freight)
    if (!Number.isFinite(price)) return null
    const days = eddDaysFromToday(cheapest.edd)
    return { pricePaise: Math.round(price * 100), minTransitDays: days, maxTransitDays: days }
  }

  /** Every courier RapidShyp offers on the route, each bookable by its code (`serviceId`).
   *  RapidShyp answers with one total per courier, so no itemised charges. The COD list is
   *  a second call: a courier missing from it does not collect cash. */
  async quoteOptions(query: RateQuery): Promise<RateOption[]> {
    const [couriers, codCouriers] = await Promise.all([
      this.serviceability({
        originPincode: query.originPincode,
        destinationPincode: query.destinationPincode,
        weightGrams: query.weightGrams,
        declaredValue: query.declaredValuePaise / 100,
        cod: query.paymentMode === 'cod',
      }),
      this.serviceability({
        originPincode: query.originPincode,
        destinationPincode: query.destinationPincode,
        weightGrams: query.weightGrams,
        declaredValue: query.declaredValuePaise / 100,
        cod: true,
      }),
    ])
    const codCodes = new Set(codCouriers.map((c) => c.courier_code))
    return couriers.flatMap((c) => {
      const price = Number(c.total_freight)
      if (!c.courier_code || !Number.isFinite(price) || price <= 0) return []
      const days = eddDaysFromToday(c.edd)
      const name = c.courier_name ?? 'RapidShyp courier'
      return [
        {
          serviceId: c.courier_code,
          serviceLabel: name,
          carrier: c.parent_courier_name || name,
          pricePaise: Math.round(price * 100),
          minTransitDays: days,
          maxTransitDays: days,
          codAvailable: codCodes.has(c.courier_code),
          charges: [],
          chargeableWeightGrams: null,
        },
      ]
    })
  }

  /** Assign AWB API: puts a courier (by its code; empty lets RapidShyp choose) on a shipment. */
  async assignAwb(shipmentId: string, courierCode?: string): Promise<AssignedAwb> {
    const result = await this.postJson<AssignAwbResponse>('/rapidshyp/apis/v1/assign_awb', {
      shipment_id: shipmentId,
      courier_code: courierCode ?? '',
    })
    if (!result.awb) {
      throw new CourierError(
        'rejected',
        this.id,
        rapidshypRefusal('RapidShyp did not assign an AWB', result.remarks),
        { reason: result.remarks?.trim() || undefined },
      )
    }
    // The courier RapidShyp actually put on the shipment: it can differ from the one asked for.
    return {
      awb: result.awb,
      courierCode: result.courier_code?.trim() || undefined,
      courierName: result.courier_name?.trim() || undefined,
      appliedWeight: result.applied_weight ?? undefined,
    }
  }

  /** Schedule Pickup API - best-effort, per shipment; swallowed by callers that already have a
   *  shipment booked, since a pickup failing here never invalidates the booking itself. */
  private async schedulePickupForShipment(
    shipmentId: string,
    awb: string,
  ): Promise<SchedulePickupResponse> {
    return this.postJson<SchedulePickupResponse>('/rapidshyp/apis/v1/schedule_pickup', {
      shipment_id: shipmentId,
      awb,
    })
  }

  /** Create pickup for parcels whose pickup RapidShyp refused at booking (`./pickup`). */
  async schedulePickup(input: SchedulePickupInput): Promise<SchedulePickupResult> {
    return scheduleRapidshypPickups(
      {
        provider: this.id,
        shipmentIdOf: (awb) => this.shipmentIdByAwb(awb),
        schedulePickup: (shipmentId, awb) => this.schedulePickupForShipment(shipmentId, awb),
      },
      input,
    )
  }

  /** RapidShyp's shipment id for an AWB, from Track Order (pickups and labels are asked by it).
   *  Which detail is the AWB's: `shipmentForAwb` (an exact AWB beats a deallocated empty one). */
  private async shipmentIdByAwb(awb: string): Promise<string | undefined> {
    const data = await this.postJson<TrackOrderResponse>('/rapidshyp/apis/v1/track_order', {
      awb,
    })
    const hit = shipmentForAwb(data.records?.flatMap((r) => r.shipment_details ?? []) ?? [], awb)
    return hit?.shipment_id ? String(hit.shipment_id) : undefined
  }

  /** The shipment id for `awb` from Track Order by RapidShyp's order id (`providerRef`). */
  private async shipmentIdByOrder(orderId: string, awb: string): Promise<string | undefined> {
    const data = await this.postJson<TrackOrderResponse>('/rapidshyp/apis/v1/track_order', {
      orderId,
    })
    const details = data.records?.flatMap((r) => r.shipment_details ?? []) ?? []
    const hit = shipmentForAwb(details, awb, { anyAwb: true })
    return hit?.shipment_id ? String(hit.shipment_id) : undefined
  }

  /**
   * Label PDF API for shipment ids, read loosely (`./label`). Its docs call it a GET with a JSON
   * body (`{ shipmentId: [...] }`), which `fetch` cannot send, so it is posted; a 404/405 answer
   * (the POST not routed) asks once more as a GET with the id in the query.
   */
  private async askLabel(shipmentIds: string[]): Promise<LabelRead> {
    const result = await this.postJson<LabelResponse>('/rapidshyp/apis/v1/generate_label', {
      shipmentId: shipmentIds,
    }).catch((error: unknown) => {
      if (!(error instanceof CourierError) || (error.status !== 404 && error.status !== 405)) {
        throw error
      }
      const query = new URLSearchParams(shipmentIds.map((id) => ['shipmentId', id]))
      return this.getJson<LabelResponse>(`/rapidshyp/apis/v1/generate_label?${query}`)
    })
    return readLabel(result)
  }

  /** The label's link for a shipment id, if Label PDF gave one (booking keeps only https). */
  async generateLabel(shipmentIds: string[]): Promise<string | undefined> {
    return (await this.askLabel(shipmentIds)).url
  }

  /**
   * Label PDF for one shipment, asked again after a short pause while it gives none
   * (`LABEL_RETRY_WAITS_MS`). A call that fails outright is not retried. What the last answer
   * said is kept in `said` for the staff message.
   */
  private async labelWithRetry(
    shipmentId: string,
    said: Map<string, string>,
  ): Promise<LabelRead | undefined> {
    const pause = this.config.wait ?? sleep
    for (let attempt = 0; attempt <= LABEL_RETRY_WAITS_MS.length; attempt += 1) {
      const waitMs = LABEL_RETRY_WAITS_MS[attempt - 1]
      if (waitMs) await pause(waitMs)
      const read = await this.askLabel([shipmentId])
      if (read.url || read.pdf) return read
      said.set(shipmentId, read.said)
    }
    return undefined
  }

  /**
   * The label PDF for a booked AWB, asked fresh each time (Print label, label sheets): its
   * shipment id by AWB, Label PDF API's link (or inline PDF), then the file behind it. Shipments
   * booked while RapidShyp gave no label link have none stored, so this is how they print
   * (23 Nov 2026).
   *
   * With `ref.providerRef` (RapidShyp's order id, e.g. `2576-2` for a rebooked order) and no
   * label by AWB, the shipment is looked up again by order id (12 Dec 2026, order 2576: the AWB
   * lookup picked a deallocated shipment). When both fail, the message carries what RapidShyp
   * answered (#2580, 13 Dec 2026) and names the order to download the label from in its panel.
   */
  async getLabel(waybill: string, ref?: CancelRef): Promise<ShippingLabelDocument> {
    const orderId = ref?.providerRef?.trim()
    const byOrder = orderId && orderId !== waybill ? orderId : undefined
    const failures: unknown[] = []
    const said = new Map<string, string>()
    const noted = (error: unknown) => {
      failures.push(error)
      return undefined
    }
    const labelFor = (shipmentId: string) => this.labelWithRetry(shipmentId, said).catch(noted)
    const byAwb = await this.shipmentIdByAwb(waybill).catch(noted)
    let label = byAwb ? await labelFor(byAwb) : undefined
    let found = Boolean(byAwb)
    if (!label && byOrder) {
      const other = await this.shipmentIdByOrder(byOrder, waybill).catch(noted)
      if (other && other !== byAwb) label = await labelFor(other)
      found ||= Boolean(other)
    }
    if (!label) {
      // A call that got no answer at all (timeout, outage, bad key) keeps its own kind.
      const failure = failures[0]
      if (!found && failure instanceof CourierError && failure.kind !== 'bad_response') {
        throw failure
      }
      const panel = byOrder
        ? ` Download it from the RapidShyp panel (order ${byOrder}) for now.`
        : ''
      const answers = [...said].map(([id, s]) => `shipment ${id}: ${s}`)
      const failed = failures.flatMap((f) =>
        f instanceof CourierError ? [`${f.message}${f.reason ? ` (${f.reason})` : ''}`] : [],
      )
      const reason = [...answers, ...failed].join(' | ').slice(0, 600) || undefined
      const heard = answers.length ? ` (RapidShyp said: ${answers.join(' | ').slice(0, 300)})` : ''
      throw new CourierError(
        'bad_response',
        this.id,
        found
          ? `RapidShyp gave no label for AWB ${waybill} yet${heard}.${panel}`
          : `RapidShyp did not find a shipment for AWB ${waybill}.${panel}`,
        { reason },
      )
    }
    if (label.pdf) return { contentType: 'application/pdf', body: label.pdf }
    const res = await courierFetch(this.id, label.url as string, {
      fetchImpl: this.fetchImpl,
      timeoutMs: COURIER_TIMEOUT_MS,
    })
    const body = new Uint8Array(await res.arrayBuffer())
    if (!isPdf(body)) {
      throw new CourierError(
        'bad_response',
        this.id,
        `RapidShyp's label for AWB ${waybill} is not a PDF.`,
      )
    }
    return { contentType: 'application/pdf', body }
  }

  /** Booking calls for `./booking`, which holds the create-shipment flow. */
  private calls(): BookingCalls {
    return {
      provider: this.id,
      config: this.config,
      post: <T>(path: string, body: unknown) => this.postJson<T>(path, body),
      get: <T>(path: string) => this.getJson<T>(path),
      assignAwb: (shipmentId, courierCode) => this.assignAwb(shipmentId, courierCode),
      findShipmentId: (orderRef, contact) => this.findShipmentId(orderRef, contact),
      ...(this.config.wait ? { wait: this.config.wait } : {}),
      cancel: (orderId) => this.cancel(orderId),
      schedulePickup: (shipmentId, awb) => this.schedulePickupForShipment(shipmentId, awb),
      generateLabel: (shipmentIds) => this.generateLabel(shipmentIds),
      courierQuote: (input, courierCode) => this.courierQuote(input, courierCode),
    }
  }

  /**
   * The courier with this code on the parcel's route, from serviceability: its name and price.
   * For refusal messages only (`./finish` `pickedCourier`), so "Amazon Shipping Surface", never
   * "courier 8001", and the price the wallet must cover.
   */
  private async courierQuote(
    input: CreateShipmentInput,
    courierCode: string,
  ): Promise<{ name?: string | undefined; pricePaise?: number | undefined } | undefined> {
    const list = await this.serviceability({
      originPincode: input.from.pincode || this.config.originPincode,
      destinationPincode: input.to.pincode,
      weightGrams: input.weightGrams,
      declaredValue: input.valuePaise / 100,
      cod: input.paymentMode === 'cod',
    })
    const hit = list.find((c) => String(c.courier_code ?? '') === courierCode)
    if (!hit) return undefined
    const price = Number(hit.total_freight)
    return {
      name: hit.courier_name?.trim() || undefined,
      pricePaise: Number.isFinite(price) && price > 0 ? Math.round(price * 100) : undefined,
    }
  }

  /**
   * Track Order by order id: the shipment id of an order create_order just made (`./booking`).
   * Asked by order id alone, then with the receiver's 10-digit phone (a `+91` number may not
   * match); what each answered comes back for the staff message.
   */
  private async findShipmentId(
    orderId: string,
    contact: { phone: string; email?: string | undefined },
  ): Promise<FoundShipment> {
    const phone = contact.phone.replace(/\D/g, '').slice(-10)
    const asks = [{ orderId }, { orderId, contact: phone }]
    const said: string[] = []
    for (const body of asks) {
      try {
        const data = await this.postJson<TrackOrderResponse>('/rapidshyp/apis/v1/track_order', body)
        const shipments = data.records?.flatMap((r) => r.shipment_details ?? []) ?? []
        const found = foundShipment(shipments)
        if (found) return found
        said.push(
          `${'contact' in body ? 'with phone' : 'by order id'}: success ${String(data.success)}, "${data.msg ?? ''}", ${data.records?.length ?? 0} records, ${shipments.length} shipments`,
        )
      } catch (error) {
        said.push(
          `${'contact' in body ? 'with phone' : 'by order id'}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    return { id: undefined, said: said.join('; ') }
  }

  /*
   * No `pushOrder` (8 Dec 2026, owner): new orders are no longer sent to RapidShyp in advance;
   * booking creates the order there with its real package (see `./booking`). Orders pushed
   * before that can still be taken back below when they are cancelled here.
   */

  /** A pending order pushed before 8 Dec 2026 goes like a booked one: `cancel_order` by order id. */
  async cancelPushedOrder(pushed: PushOrderResult): Promise<void> {
    await this.cancel(pushed.externalOrderId)
  }

  /** Wrapper, or create_order then assign_awb for a picked courier: see `./booking`. */
  async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
    return bookRapidshypShipment(this.calls(), input)
  }

  /** B2C Tracking API. Looks the AWB up directly - no order id needed (`./track`). */
  async track(waybill: string): Promise<Tracking> {
    const data = await this.postJson<TrackOrderResponse>('/rapidshyp/apis/v1/track_order', {
      awb: waybill,
    })
    return rapidshypTracking(this.id, waybill, data)
  }

  /**
   * Cancel a RapidShyp order. `orderIdOrWaybill` is RapidShyp's own order id (`providerRef` on
   * the shared shipment record) - `packages/core/src/shipping/shipment-cancel.ts` passes
   * `providerRef || waybill`, so an older shipment booked before that field existed still gets
   * a best-effort attempt with the waybill. With `ref` (the stored shipment's AWB and
   * `providerRef`) the AWB is first freed with De-allocate Shipment, then `cancel_order` runs:
   * RapidShyp refuses to cancel an order whose AWB is still at the courier ("Unable to Process
   * cancellation at courier end", order 2576, 12 Dec 2026). No AWB or no order id (booking's own
   * clean-up, `cancelPushedOrder`): `cancel_order` only. Details in `./cancel`.
   */
  async cancel(orderIdOrWaybill: string, ref?: CancelRef): Promise<void> {
    await cancelRapidshypShipment(
      {
        provider: this.id,
        storeName: this.config.storeName,
        post: (path, body) => this.postJson(path, body),
      },
      orderIdOrWaybill,
      ref,
    )
  }

  /**
   * NDR Action API. `action` values per the docs' request-parameter table
   * ("RE_ATTEMPT" / "RETURN") do not match its own curl sample ("REATTEMPT",
   * no underscore); this follows the sample literally since it is the one
   * value shown actually sent on the wire, and should be revisited if a live
   * account rejects it. `change_address` reuses the reattempt action with the
   * updated address, same as Shiprocket's and Delhivery's own change-of-address
   * mapping - RapidShyp's NDR API has no separate action for it.
   */
  async ndrAction(input: NdrActionInput): Promise<NdrActionResult> {
    const body: Record<string, string> = {
      awb: input.waybill,
      action: input.action === 'rto' ? 'RETURN' : 'REATTEMPT',
    }
    if (input.phone) body.phone = input.phone
    if (input.address) body.address1 = input.address
    const result = await this.postJson<NdrActionResponse>('/rapidshyp/apis/v1/ndr/action', body)
    const ok = String(result.status).toUpperCase() === 'SUCCESS'
    if (!ok) {
      throw new CourierError(
        'rejected',
        this.id,
        result.remarks || 'RapidShyp rejected the NDR action.',
      )
    }
    return { accepted: true }
  }

  /**
   * Reverse pickup: Return Pincode Serviceability (to pick a courier) ->
   * Create Return Order -> Return Schedule Pickup (assigns the courier and
   * returns the AWB). Mirrors how `packages/shipping-shiprocket` books a
   * return: create, then a second call to actually get an AWB.
   */
  async createReturnPickup(input: ReturnPickupInput): Promise<CreateShipmentResult> {
    const couriers = await this.serviceability({
      originPincode: input.from.pincode,
      destinationPincode: input.to.pincode,
      weightGrams: input.weightGrams,
      declaredValue: input.valuePaise / 100,
      isReturn: true,
    })
    const courierCode = couriers[0]?.courier_code
    if (!courierCode) {
      throw new CourierError(
        'rejected',
        this.id,
        'No RapidShyp courier can collect this return on this route.',
      )
    }

    const order = await this.postJson<ReturnOrderResponse>('/rapidshyp/apis/v1/create_return', {
      orderId: input.reference,
      orderDate: new Date().toISOString().slice(0, 10),
      pickupLocation: {
        pickup_customer_name: input.from.name,
        pickup_phone: input.from.phone,
        pickup_address: input.from.line1,
        pickup_address_2: input.from.line2 ?? '',
        pickup_pincode: input.from.pincode,
      },
      storeName: this.config.storeName,
      deliveryAddress_name: this.config.pickupAddressName,
      // One item at the parcel's weight, as for bookings (`./weight` parcelItem).
      orderItems: [
        parcelItem(
          input.lines,
          input.reference,
          packageDetails({ weightGrams: input.weightGrams }).packageWeight,
        ),
      ],
      packageDetails: packageDetails({ weightGrams: input.weightGrams }),
    })
    const shipmentId = order.shipment?.[0]?.shipment_id
    if (!shipmentId) {
      throw new CourierError(
        'rejected',
        this.id,
        `RapidShyp rejected the return: ${order.remark || 'no detail returned'}`,
      )
    }

    const scheduled = await this.postJson<ReturnScheduleResponse>(
      '/rapidshyp/apis/v1/return_schedule_pickup',
      { shipment_id: shipmentId, courier_code: courierCode },
    )
    if (!scheduled.awb) {
      throw new CourierError(
        'rejected',
        this.id,
        `RapidShyp created return shipment ${shipmentId} but did not assign a courier: ${scheduled.remarks || 'no detail returned'}`,
      )
    }
    return { waybill: scheduled.awb, providerRef: shipmentId }
  }

  /**
   * Fetch Pickup Location API - used by the Connect page's "Test connection"
   * to offer a dropdown of the merchant's already-registered pickup
   * locations instead of a free-text nickname that must match exactly. Not
   * part of the shared `ShippingProvider` contract (no other courier here
   * exposes an equivalent lookup); called directly by
   * `testShippingConnection`, same pattern as `quoteOptions`.
   */
  async listPickupLocations(): Promise<
    Array<{
      name: string
      city: string | undefined
      pincode: string | undefined
      status: string | undefined
    }>
  > {
    const data = await this.getJson<PickupLocation | PickupLocation[]>(
      '/rapidshyp/apis/v1/fetch_pickup_location',
    )
    const list = Array.isArray(data) ? data : [data]
    return list
      .filter((l) => l.pickup_name)
      .map((l) => ({
        name: l.pickup_name as string,
        city: l.city,
        pincode: l.pin_code,
        status: l.status,
      }))
  }

  /** Create Pickup Location API - not yet wired to a "register a new location" UI action;
   *  implemented so the Connect page can add one later without a second round of doc-reading. */
  async createPickupLocation(input: {
    addressName: string
    contactName: string
    contactNumber: string
    email?: string
    addressLine1: string
    addressLine2?: string
    pincode: string
    gstin?: string
  }): Promise<{ pickupLocationName: string }> {
    const result = await this.postJson<{
      status?: string
      remark?: string
      pickup_location_name?: string
    }>('/rapidshyp/apis/v1/create/pickup_location', {
      address_name: input.addressName,
      contact_name: input.contactName,
      contact_number: input.contactNumber,
      email: input.email ?? '',
      address_line: input.addressLine1,
      address_line2: input.addressLine2 ?? '',
      pincode: input.pincode,
      gstin: input.gstin ?? '',
      use_alt_rto_address: false,
    })
    if (!result.pickup_location_name) {
      throw new CourierError(
        'rejected',
        this.id,
        `RapidShyp did not create the pickup location: ${result.remark || 'no detail returned'}`,
      )
    }
    return { pickupLocationName: result.pickup_location_name }
  }

  async verifyCredentials(): Promise<CredentialCheck> {
    try {
      await this.postJson<ServiceabilityResponse>('/rapidshyp/apis/v1/serviceabilty_check', {
        Pickup_pincode: this.config.originPincode,
        Delivery_pincode: this.config.originPincode,
        cod: false,
        total_order_value: 100,
        weight: 0.5,
      })
      return { ok: true, message: `Connected to RapidShyp at ${this.baseUrl}.` }
    } catch (error) {
      if (error instanceof CourierError && error.kind === 'auth') {
        return {
          ok: false,
          message:
            'RapidShyp rejected the API key. Check Settings > API on the RapidShyp dashboard.',
        }
      }
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Could not verify RapidShyp credentials.',
      }
    }
  }
}

const fields: ProviderField[] = [
  {
    key: 'apiKey',
    label: 'API key',
    secret: true,
    required: true,
    help: 'From the RapidShyp dashboard: Settings > API.',
  },
  {
    key: 'storeName',
    label: 'Store name',
    required: true,
    help: 'RapidShyp\'s channel identifier. Use "DEFAULT" unless RapidShyp set up a named channel for you.',
  },
  {
    key: 'pickupAddressName',
    label: 'Pickup location nickname',
    required: true,
    help: 'The registered pickup location nickname, spelled exactly as on the RapidShyp dashboard.',
  },
  { key: 'originPincode', label: 'Origin PIN code', required: true },
  {
    key: 'baseUrl',
    label: 'API base URL',
    help: 'Leave blank for production.',
  },
]

export const rapidshypFactory: ShippingProviderFactory<RapidshypConfig> = {
  id: 'rapidshyp',
  label: 'RapidShyp',
  fields,
  capabilities: RAPIDSHYP_CAPABILITIES,
  validateConfig(raw) {
    const r = (raw ?? {}) as Record<string, string | undefined>
    const errors: string[] = []
    if (!r.apiKey?.trim()) errors.push('API key is required')
    if (!r.storeName?.trim()) errors.push('store name is required')
    if (!r.pickupAddressName?.trim()) errors.push('pickup location nickname is required')
    if (!isValidPincode(r.originPincode?.trim())) errors.push('origin PIN code must be 6 digits')
    const baseUrlProblem = courierBaseUrlProblem(r.baseUrl, ['rapidshyp.com'])
    if (baseUrlProblem) errors.push(baseUrlProblem)
    if (errors.length) return { ok: false, errors }
    return {
      ok: true,
      config: {
        apiKey: r.apiKey as string,
        storeName: (r.storeName as string).trim(),
        pickupAddressName: (r.pickupAddressName as string).trim(),
        originPincode: (r.originPincode as string).trim(),
        baseUrl: r.baseUrl?.trim() || undefined,
      },
    }
  },
  create: (config) => new RapidshypProvider(config),
}

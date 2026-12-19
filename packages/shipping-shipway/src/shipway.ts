/**
 * Shipway adapter: an Indian courier aggregator (shipway.com). One account books many couriers;
 * Shipway's own rate card prices each one. Auth is HTTP Basic with the account email and its
 * License Key (Shipway > Profile > Manage profile); there is no login step and NO TEST MODE:
 * every call that books, cancels or schedules is real. Tests mock `fetch`; never point them here.
 *
 * Read from Shipway's Postman docs (apidocs.shipway.com, read 18 Dec 2026); wire shapes and the
 * guesses are in `mapping.ts`:
 *
 *   GET  /getshipwaycarrierrates     price per carrier for a route (no delivery days)
 *   GET  /getcarrier                 every carrier; the merchant's own accounts have no price
 *   GET  /pincodeserviceable         carriers serving a PIN, per payment type
 *   POST /v2orders                   with warehouse_id: order + AWB + label link, one call
 *   POST /Createmanifest/            manifest booked orders (by our order ids)
 *   POST /createpickup/              a pickup per carrier and payment type
 *   POST /Cancel/                    cancel by AWB (at the courier for a few couriers only,
 *                                    otherwise inside Shipway; the docs list which)
 *   POST /Cancelorders/              cancel a Shipway order still without an AWB
 *   POST /Createreturns              return + reverse AWB (reverse auto-assignment on)
 *   GET  /Getreturnreasons           the account's return reasons
 *   GET  /tracking                   up to 100 AWBs, with history
 *   GET  /getwarehouses              pickup warehouses, for the Connect page
 *   Tracking webhook                 unsigned; our URL carries a secret token (`parseWebhook`)
 *
 * NOT IMPLEMENTED: NDR actions (need Shipway's order id per AWB), wallet (no endpoint), the
 * billed charge (no endpoint), insurance as an API field (Shipway insures API bookings itself:
 * see `SHIPWAY_INSURANCE` in `./client`).
 */
import { logger } from '@commerce/observability/logging'
import {
  type CancelRef,
  COURIER_TIMEOUT_MS,
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  type CredentialCheck,
  courierFetch,
  courierJson,
  courierLookupFetch,
  courierOrderRef,
  type OwnCourierAccount,
  openCourierConnections,
  type RateOption,
  type RateQuery,
  type RateQuote,
  type ReturnPickupInput,
  type SchedulePickupInput,
  type SchedulePickupResult,
  type Serviceability,
  type ServiceabilityQuery,
  type ShippingProvider,
  type Tracking,
  type WebhookNotice,
  type WebhookRequest,
} from '@commerce/shipping'
import {
  type CancelResponse,
  type CarriersResponse,
  courierName,
  isYes,
  type OrderResponse,
  orderBody,
  paiseOf,
  type RateCardRow,
  type RatesResponse,
  type ReturnResponse,
  readOwnAccounts,
  readTracking,
  returnBody,
  type ServiceableResponse,
  SHIPWAY_BASE_URL,
  type TrackingRow,
  type WarehouseRow,
} from './mapping'
import { scheduleShipwayPickups } from './pickup'
import { parseShipwayWebhook } from './webhook'

export { SHIPWAY_BASE_URL }

/** Shipway's docs: "Maximum recommended: 100 AWB numbers per request". */
export const SHIPWAY_TRACK_BATCH = 100

/** How many order ids a booking tries when Shipway already holds one (`2471`, `2471-1`, ...). */
const ORDER_ID_TRIES = 3

/** One rate-card answer: `ok` when Shipway gave carriers and did not say it failed. */
type RateAsk = { ok: boolean; rows: RateCardRow[] }

/** A 4xx refusal or an odd body (maybe the decimal weight) is worth one whole-kg retry; a
 *  timeout, 5xx outage, rate limit or bad key is not. */
function retryableRateError(error: unknown): boolean {
  if (!(error instanceof CourierError)) return false
  if (error.kind === 'rejected' || error.kind === 'bad_response') return true
  return error.kind === 'unavailable' && error.status !== undefined && error.status < 500
}

export type ShipwayConfig = {
  /** The email the Shipway account signs in with: Basic auth's username. */
  email: string
  /** Shipway > Profile > Manage profile: Basic auth's password. Never logged or shown. */
  licenseKey: string
  /** The Shipway warehouse id parcels are picked up from (Connect page lists them). */
  warehouseId: string
  /** Where RTOs and returns go; the pickup warehouse when blank. */
  returnWarehouseId?: string | undefined
  originPincode: string
  /** The return reason sent on reverse pickups; Shipway's "Others" (or its first) when blank. */
  returnReasonId?: string | undefined
  /** The `token` in the webhook URL pasted into Shipway. Required: without it every push is refused. */
  webhookSecret?: string | undefined
  baseUrl?: string | undefined
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch | undefined
  /** Injected for tests; the clock for `order_date`. */
  now?: (() => Date) | undefined
}

export class ShipwayProvider implements ShippingProvider {
  readonly id = 'shipway'
  readonly label = 'Shipway'
  readonly trackBatchSize = SHIPWAY_TRACK_BATCH
  /** Rate card `delivery_charge` vs what Shipway's wallet takes is not confirmed yet. */
  readonly quoteIsCharge = false
  /** Pickups go per carrier for the given parcels (`./pickup`), never joined to another. */
  readonly pickupPerParcel = true

  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  /** Rates and PIN lookups only, never a booking, cancel or pickup (`courierLookupFetch`). */
  private readonly lookupFetch: typeof fetch
  /** Rate asks in flight by query string: checkout asks the same route several times at once. */
  private readonly inflight = new Map<string, Promise<RateAsk>>()
  /** One `getcarrier` answer for this provider's life (a bulk batch asks once per parcel). */
  private ownAccountsAsk: Promise<OwnCourierAccount[]> | null = null

  constructor(private readonly config: ShipwayConfig) {
    this.baseUrl = (config.baseUrl || SHIPWAY_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = config.fetchImpl ?? fetch
    this.lookupFetch = config.fetchImpl ?? courierLookupFetch
  }

  private get returnWarehouseId(): string {
    return this.config.returnWarehouseId || this.config.warehouseId
  }

  private headers(json: boolean): Record<string, string> {
    const token = Buffer.from(`${this.config.email}:${this.config.licenseKey}`).toString('base64')
    return {
      Authorization: `Basic ${token}`,
      Accept: 'application/json',
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    }
  }

  private async get<T>(path: string, fetchImpl = this.fetchImpl): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      headers: this.headers(false),
      fetchImpl,
      timeoutMs: COURIER_TIMEOUT_MS,
    })
    return courierJson<T>(this.id, res)
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify(body),
      fetchImpl: this.fetchImpl,
      timeoutMs: COURIER_TIMEOUT_MS,
    })
    return courierJson<T>(this.id, res)
  }

  /** A checkout quote asks prepaid and COD rates at once. */
  async openConnections(): Promise<void> {
    await openCourierConnections(this.baseUrl, 2)
  }

  /**
   * The rate card for a route, weight in KILOGRAMS (unlike booking's grams). GUESS: the
   * optional parameters' spelling (the docs' table says Weight/Length/Breadth/Height/shipment
   * type/cummulativePrice; its sample URL is camelCase). GUESS: the docs call `Weight` "Integer,
   * in kg", but rounding a 350 g parcel up to 1 kg would quote 1 kg prices. So the decimal kg
   * (0.35) goes first; only when Shipway answers that with an error, a non-success or an empty
   * `rate_card` is it asked ONCE more with whole kilograms rounded up (min 1), and that answer
   * is used. Timeouts and outages are not retried. Each ask is logged with the form used, so
   * the first real check shows which one Shipway takes.
   */
  private async rateCard(query: RateQuery): Promise<RateCardRow[]> {
    const cod = query.paymentMode === 'cod'
    const params = new URLSearchParams({
      fromPincode: query.originPincode,
      toPincode: query.destinationPincode,
      paymentType: cod ? 'cod' : 'prepaid',
      shipment_type: '1',
    })
    if (query.dimensionsCm) {
      params.set('length', String(Math.max(1, Math.round(query.dimensionsCm.length))))
      params.set('breadth', String(Math.max(1, Math.round(query.dimensionsCm.width))))
      params.set('height', String(Math.max(1, Math.round(query.dimensionsCm.height))))
    }
    if (cod) params.set('cummulativePrice', String(Math.round(query.declaredValuePaise / 100)))
    const kg = Math.max(query.weightGrams, 1) / 1000
    const wholeKg = Math.max(1, Math.ceil(kg))
    const route = { provider: this.id, paymentType: params.get('paymentType') }

    let first: RateAsk
    try {
      first = await this.rateAsk(params, kg)
    } catch (error) {
      if (!retryableRateError(error) || wholeKg === kg) throw error
      first = { ok: false, rows: [] }
    }
    if (first.ok) {
      logger.info('shipway rate card answered', { ...route, weightForm: 'decimal', weightKg: kg })
      return first.rows
    }
    if (wholeKg === kg) return first.rows
    const second = await this.rateAsk(params, wholeKg)
    logger.info('shipway rate card answered', {
      ...route,
      weightForm: second.ok ? 'whole' : 'none',
      weightKg: wholeKg,
      decimalKg: kg,
    })
    return second.rows
  }

  /** One rate-card ask at a weight; identical asks in flight share one call. */
  private rateAsk(base: URLSearchParams, weightKg: number): Promise<RateAsk> {
    const params = new URLSearchParams(base)
    params.set('weight', String(weightKg))
    const key = params.toString()
    const running = this.inflight.get(key)
    if (running) return running
    const call = this.get<RatesResponse>(`/getshipwaycarrierrates?${key}`, this.lookupFetch)
      .then((data): RateAsk => {
        const rows = Array.isArray(data.rate_card) ? data.rate_card : []
        const refused = data.success === false || /^(false|error|fail)/i.test(String(data.success))
        return { ok: rows.length > 0 && !refused, rows: refused ? [] : rows }
      })
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, call)
    return call
  }

  /** Every carrier on Shipway's rate card for the route, bookable by its `carrier_id`. Shipway
   *  gives no delivery days, so those stay null (the merchant's transit days fill in). On a COD
   *  ask the fee for collecting the cash comes apart from the delivery charge: both are the price. */
  async quoteOptions(query: RateQuery): Promise<RateOption[]> {
    const rows = await this.rateCard(query)
    return rows.flatMap((r) => {
      const freight = paiseOf(r.delivery_charge)
      const id = r.carrier_id === undefined ? '' : String(r.carrier_id)
      if (!id || freight === null || freight <= 0) return []
      const codFee = query.paymentMode === 'cod' ? Math.max(paiseOf(r.cod_charges) ?? 0, 0) : 0
      const name = courierName(r.courier_name)
      const weight = Number(r.charged_weight)
      return [
        {
          serviceId: id,
          serviceLabel: name,
          carrier: name,
          pricePaise: freight + codFee,
          minTransitDays: null,
          maxTransitDays: null,
          // A COD ask lists only carriers that collect cash; a prepaid one does not say.
          codAvailable: query.paymentMode === 'cod' ? true : null,
          charges: [
            { kind: 'freight' as const, pricePaise: freight },
            ...(codFee > 0 ? [{ kind: 'cod' as const, pricePaise: codFee }] : []),
          ],
          chargeableWeightGrams: Number.isFinite(weight) && weight > 0 ? weight * 1000 : null,
        },
      ]
    })
  }

  /** The merchant's own courier accounts ("Manage Own Courier"), which the rate card leaves out. */
  ownAccounts(): Promise<OwnCourierAccount[]> {
    this.ownAccountsAsk ??= this.get<CarriersResponse>('/getcarrier', this.lookupFetch)
      .then(readOwnAccounts)
      .catch((error) => {
        this.ownAccountsAsk = null
        throw error
      })
    return this.ownAccountsAsk
  }

  /** The cheapest carrier's price, for a single-number rate slot. */
  async quoteRate(query: RateQuery): Promise<RateQuote | null> {
    const options = await this.quoteOptions(query)
    if (options.length === 0) return null
    const cheapest = Math.min(...options.map((o) => o.pricePaise))
    return { pricePaise: cheapest, minTransitDays: null, maxTransitDays: null }
  }

  /** `pincodeserviceable` lists the carriers serving the destination, per payment type. */
  async checkServiceability(query: ServiceabilityQuery): Promise<Serviceability> {
    const data = await this.get<ServiceableResponse>(
      `/pincodeserviceable?pincode=${encodeURIComponent(query.destinationPincode)}`,
      this.lookupFetch,
    )
    const rows = Array.isArray(data.message) ? data.message : []
    const types = new Set(rows.map((r) => String(r.payment_type ?? '').toUpperCase()))
    const serviceable = rows.length > 0
    return {
      provider: this.id,
      serviceable,
      codAvailable: types.has('C'),
      prepaidAvailable: types.has('P') || (serviceable && !types.has('C')),
      minTransitDays: null,
      maxTransitDays: null,
      reason: serviceable ? null : 'No Shipway carrier serves this PIN code.',
    }
  }

  /** Cancel a Shipway order that has no AWB (best-effort clean-up after a failed booking). */
  private async cancelOrders(orderIds: string[]): Promise<void> {
    await this.post<unknown>('/Cancelorders/', { order_ids: orderIds })
  }

  /**
   * One `v2orders` call books the parcel: the order, its AWB and a public label link. The chosen
   * carrier (`serviceId`, the rate card's `carrier_id`) goes as `carrier_id`; empty lets Shipway
   * pick. An order id Shipway already holds moves to the next (`courierOrderRef`). An order made
   * without an AWB is cancelled again, so it never sits in Shipway waiting to be booked by hand.
   */
  async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
    const now = this.config.now?.() ?? new Date()
    const warehouses = {
      warehouseId: this.config.warehouseId,
      returnWarehouseId: this.returnWarehouseId,
    }
    for (let skip = 0; skip < ORDER_ID_TRIES; skip += 1) {
      const orderId = courierOrderRef(input, skip)
      const data = await this.post<OrderResponse>(
        '/v2orders',
        orderBody(input, orderId, warehouses, now),
      )
      const awb = data.awb_response?.AWB
      if (awb !== undefined && String(awb).trim()) {
        const carrierId = data.awb_response?.carrier_id
        const label = data.awb_response?.shipping_url
        return {
          waybill: String(awb).trim(),
          providerRef: orderId,
          labelUrl: label?.startsWith('https://') ? label : undefined,
          ...(carrierId !== undefined && String(carrierId)
            ? { bookedService: { id: String(carrierId) } }
            : {}),
          ...(skip > 0
            ? { bookingNote: `Booked as ${orderId} on Shipway (an earlier order id was taken).` }
            : {}),
        }
      }
      const said = data.awb_response?.message || data.message || 'no detail returned'
      // GUESS: Shipway's wording for an order id it already has (docs show "craated already").
      if (!isYes(data.success) && /already|duplicate/i.test(data.message ?? '')) continue
      if (isYes(data.success)) await this.cancelOrders([orderId]).catch(() => undefined)
      throw new CourierError('rejected', this.id, `Shipway did not book the parcel: ${said}`, {
        reason: said,
      })
    }
    throw new CourierError(
      'rejected',
      this.id,
      'Shipway already holds every order id tried for this order. Cancel the old one in Shipway, then book again.',
    )
  }

  async trackMany(waybills: string[]): Promise<Map<string, Tracking | null>> {
    const out = new Map<string, Tracking | null>(waybills.map((w) => [w, null]))
    if (waybills.length === 0) return out
    const qs = new URLSearchParams({ awb_numbers: waybills.join(','), tracking_history: '1' })
    const rows = await this.get<TrackingRow[] | TrackingRow>(`/tracking?${qs}`)
    for (const row of Array.isArray(rows) ? rows : [rows]) {
      const tracking = readTracking(row)
      if (tracking && out.has(tracking.waybill)) out.set(tracking.waybill, tracking)
    }
    return out
  }

  async track(waybill: string): Promise<Tracking> {
    const found = (await this.trackMany([waybill])).get(waybill)
    if (!found)
      throw new CourierError('bad_response', this.id, 'Shipway has no record of this AWB.')
    return found
  }

  /** Raw tracking rows, for the pickup flow (which needs each AWB's carrier and order id). */
  async trackingRows(waybills: string[]): Promise<TrackingRow[]> {
    const qs = new URLSearchParams({ awb_numbers: waybills.join(','), tracking_history: '0' })
    const rows = await this.get<TrackingRow[] | TrackingRow>(`/tracking?${qs}`)
    return Array.isArray(rows) ? rows : [rows]
  }

  /**
   * Cancel by AWB. Core passes `providerRef || waybill` first, so the AWB is read from `ref` when
   * it is there. Shipway unassigns the AWB at the courier only for some couriers (docs: Amazon
   * Shipping, DTDC DP, Dunzo, Ecom Express, FedEx, iThink, Pickrr, Shiprocket); for the rest the
   * cancel happens inside Shipway only. The order is then cancelled too (best-effort), so it is
   * not booked again from Shipway's panel.
   */
  async cancel(waybillOrRef: string, ref?: CancelRef): Promise<void> {
    const awb = ref?.waybill || waybillOrRef
    const data = await this.post<CancelResponse>('/Cancel/', { awb_number: [awb] })
    const done = (data.shipment_success_tracking_numbers ?? '').split(',').map((s) => s.trim())
    if (data.success !== true || data.error === true || !done.includes(awb)) {
      throw new CourierError(
        'rejected',
        this.id,
        `Shipway did not cancel AWB ${awb}: ${data.message || 'no detail returned'}`,
        { reason: data.message || undefined },
      )
    }
    const orderId = ref?.providerRef?.trim()
    if (orderId && orderId !== awb) await this.cancelOrders([orderId]).catch(() => undefined)
  }

  /** Createmanifest for booked orders, by the order ids we sent. Best-effort before a pickup. */
  async createManifest(orderIds: string[]): Promise<string | undefined> {
    const data = await this.post<Record<string, unknown>>('/Createmanifest/', {
      order_ids: orderIds,
    })
    const id = data['manifest ids'] ?? data.manifest_ids
    return isYes(data.status) || isYes(data.success) ? String(id ?? '') || undefined : undefined
  }

  /** Manifest, then a pickup per carrier and payment type for the given parcels (`./pickup`). */
  async schedulePickup(input: SchedulePickupInput): Promise<SchedulePickupResult> {
    return scheduleShipwayPickups(
      {
        provider: this.id,
        warehouseId: this.config.warehouseId,
        returnWarehouseId: this.returnWarehouseId,
        manifest: (ids) => this.createManifest(ids),
        trackingRows: (awbs) => this.trackingRows(awbs),
        orderPaymentType: (orderId) => this.orderPaymentType(orderId),
        post: (path, body) => this.post(path, body),
      },
      input,
    )
  }

  /** 'C' or 'P' for an order, from GET Orders' `payment_method` (GUESS: COD reads "COD"). */
  private async orderPaymentType(orderId: string): Promise<'C' | 'P'> {
    const data = await this.get<{ message?: Array<{ payment_method?: string }> | string }>(
      `/getorders?orderid=${encodeURIComponent(orderId)}`,
    )
    const method = Array.isArray(data.message) ? (data.message[0]?.payment_method ?? '') : ''
    return /cod|cash/i.test(method) ? 'C' : 'P'
  }

  /** The return reason to send: the configured one, else Shipway's "Others", else its first. */
  private async returnReasonId(): Promise<string> {
    if (this.config.returnReasonId) return this.config.returnReasonId
    const data = await this.get<{ message?: Array<{ id?: string; reason?: string }> | string }>(
      '/Getreturnreasons',
    )
    const list = Array.isArray(data.message) ? data.message : []
    const pick = list.find((r) => /other/i.test(r.reason ?? '')) ?? list[0]
    if (!pick?.id) {
      throw new CourierError(
        'rejected',
        this.id,
        'Shipway has no return reasons set up. Add one in the Shipway panel, then try again.',
      )
    }
    return String(pick.id)
  }

  /** "Generate Reverse Pickup": the return and its reverse AWB in one `Createreturns` call. */
  async createReturnPickup(input: ReturnPickupInput): Promise<CreateShipmentResult> {
    const reason = await this.returnReasonId()
    const now = this.config.now?.() ?? new Date()
    // ReturnPickupInput carries no payment mode, so it is read from the original order's first
    // Shipway booking (order id = the order number, `courierOrderRef`). Prepaid when Shipway
    // does not hold that order (shipped with another courier) or the lookup fails.
    const paymentType = await this.orderPaymentType(String(input.orderNumber)).catch(
      () => 'P' as const,
    )
    const data = await this.post<ReturnResponse>(
      '/Createreturns',
      returnBody(input, reason, this.returnWarehouseId, now, paymentType),
    )
    const awb = data.awb_response?.AWB
    const rma = data.create_return_response?.rma_no
    if (awb !== undefined && String(awb).trim()) {
      return { waybill: String(awb).trim(), providerRef: rma || input.reference }
    }
    const said =
      data.awb_response?.message ||
      data.create_return_response?.message ||
      data.message ||
      'no detail returned'
    throw new CourierError(
      'rejected',
      this.id,
      rma
        ? `Shipway created return ${rma} but gave no AWB (${said}). Turn on reverse auto-assignment in Shipway, or assign a courier there.`
        : `Shipway did not create the return: ${said}`,
      { reason: said },
    )
  }

  /**
   * Shipway signs nothing, so the webhook URL pasted into Shipway (Track > Tracking Webhooks)
   * carries our secret as `?token=`. Fails closed without one. Only the AWBs are taken from the
   * body: core re-reads each one through `track()` before anything changes.
   */
  async parseWebhook(request: WebhookRequest): Promise<WebhookNotice[]> {
    return parseShipwayWebhook(this.id, this.config.webhookSecret, request)
  }

  /** Shipway's pickup warehouses, for the Connect page's dropdown (by warehouse id). */
  async listPickupLocations(): Promise<
    Array<{ name: string; city: string | undefined; pincode: string | undefined }>
  > {
    const data = await this.get<{ message?: Record<string, WarehouseRow> | string }>(
      '/getwarehouses',
    )
    const rows = data.message && typeof data.message === 'object' ? Object.values(data.message) : []
    return rows
      .filter((w) => w.warehouse_id)
      .map((w) => ({
        name: String(w.warehouse_id),
        city: [w.title, w.city].filter(Boolean).join(', ') || undefined,
        pincode: w.pincode || undefined,
      }))
  }

  /** A PIN lookup on the origin is the cheapest authenticated call; a wrong key is a 401. */
  async verifyCredentials(): Promise<CredentialCheck> {
    try {
      await this.get<ServiceableResponse>(
        `/pincodeserviceable?pincode=${this.config.originPincode}`,
      )
      return { ok: true, message: 'Connected to Shipway.' }
    } catch (error) {
      if (error instanceof CourierError && error.kind === 'auth') {
        return {
          ok: false,
          message:
            'Shipway rejected the email or License Key. Copy the key again from Shipway > Profile > Manage profile.',
        }
      }
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Could not verify Shipway credentials.',
      }
    }
  }
}

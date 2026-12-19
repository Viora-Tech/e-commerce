/**
 * Delhivery adapter. Ported from two of Kuldeep's earlier integrations:
 * the Shopify delivery-promise app (serviceability + expected TAT) and the
 * Medusa fulfilment plugin (waybill, shipment create, track, cancel).
 *
 * Endpoints, all under {base}, all `Authorization: Token {apiToken}`:
 *
 *   GET  /c/api/pin-codes/json/?filter_codes={pin}          serviceability
 *   GET  /api/dc/expected_tat?origin_pin=&destination_pin=   transit days
 *   GET  /waybill/api/bulk/json/?count=1                     reserve a waybill
 *   POST /api/cmu/create.json  (form: format=json&data=…)    create shipment
 *   GET  /api/v1/packages/json/?waybill=a,b,c                tracking, up to 50 per call
 *   POST /api/p/edit (cancel), packing slip and pickup request: see label-pickup.ts
 *
 * TWO CALLS FOR AN ESTIMATE, NOT ONE
 *
 * Serviceability answers "will we carry a parcel there, and can it be COD" -
 * and says nothing about how long. Transit time lives on the expected_tat
 * endpoint. Verified against a live account: 2 days Sonipat to Delhi, 5 to
 * Bangalore, 9 to Kochi, 11 to Port Blair. Without it every destination in
 * the country shares one flat estimate.
 *
 * TAT FAILING MUST NOT FAIL THE LOOKUP. It is a second network call on an
 * endpoint whose availability depends on the account, so its failure is
 * swallowed - transit days come back null and the caller falls back to the
 * merchant's configured figures. Serviceability is the answer the customer
 * needs; the number of days is an improvement on it.
 *
 * The token comes from the store's encrypted settings, never from the
 * environment: each store ships on its own account.
 */

import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  type CredentialCheck,
  courierFetch,
  courierJson,
  courierLookupFetch,
  type NdrActionInput,
  type NdrActionResult,
  openCourierConnections,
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
  type Tracking,
  type WebhookNotice,
  type WebhookRequest,
} from '@commerce/shipping'
import {
  type CreateResponse,
  delhiveryBookedWaybill,
  delhiveryRefusal,
  delhiveryReturnPayload,
  delhiveryShipmentPayload,
  type WaybillResponse,
} from './booking'
import { DELHIVERY_BASE_URL } from './client'
import {
  cancelDelhivery,
  type DelhiveryWire,
  fetchDelhiveryLabel,
  NO_WAREHOUSE,
  requestDelhiveryPickup,
} from './label-pickup'
import {
  delhiveryEmbargoed,
  delhiveryTransitDays,
  isYes,
  MODES,
  quoteDelhiveryMode,
  type ServiceabilityResponse,
} from './rates'
import { DELHIVERY_TRACK_BATCH, delhiveryTracking, type TrackResponse } from './tracking'
import { parseDelhiveryWebhook } from './webhook'

export type DelhiveryConfig = {
  apiToken: string
  /** Delhivery client name (the "warehouse owner" on the account). */
  clientName: string
  /** Registered pickup location name, exactly as on the Delhivery dashboard. */
  pickupLocationName: string
  originPincode: string
  baseUrl?: string | undefined
  /** "S" surface or "E" express. Surface by default: it is the slower quote,
   *  and defaulting to the slower one means a misconfigured store promises too
   *  much time rather than too little. */
  mode?: 'S' | 'E' | undefined
  /**
   * A shared secret the merchant also pastes into the "extra header" field
   * Delhivery's merchant portal lets you attach to a registered webhook
   * (Merchant Portal → API → Webhooks). Delhivery's public docs describe the
   * webhook as "share any extra details which need to be passed along with
   * the scan data such as authorization header" without naming a fixed
   * signature scheme, so this is the one thing our side can actually check:
   * we send this value back to Delhivery as the header they attach, and
   * `parseWebhook` rejects a call that does not carry it — matched with a
   * timing-safe comparison. Required: leaving it blank does not disable the
   * check, it fails every webhook call closed (see `parseWebhook`), because
   * accepting unauthenticated pushes once this URL is public is not safe.
   */
  webhookSecret?: string | undefined
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch | undefined
}

/** Shape returned by /api/p/update, per the "Asynchronous NDR Package Action API" reference doc. */
type NdrUpdateResponse = { upl?: string; UploadWbns?: string; success?: boolean; error?: string }

export class DelhiveryProvider implements ShippingProvider {
  readonly id = 'delhivery'
  readonly label = 'Delhivery'
  readonly trackBatchSize = DELHIVERY_TRACK_BATCH

  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  /** Lookups only, never a booking, cancel or pickup (`courierLookupFetch`). */
  private readonly lookupFetch: typeof fetch

  constructor(private readonly config: DelhiveryConfig) {
    this.baseUrl = (config.baseUrl || DELHIVERY_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = config.fetchImpl ?? fetch
    this.lookupFetch = config.fetchImpl ?? courierLookupFetch
  }

  /** The Connect page's mode (Surface unless Express is on): what `quoteRate` prices, so a
   *  booking from that plain row goes out on it, not on the account's own default. */
  get defaultServiceId(): string {
    return this.config.mode ?? 'S'
  }

  /** Surface and Express: what a Delivery options rule's default route can name. */
  get services(): ReadonlyArray<{ serviceId: string; serviceLabel: string }> {
    return MODES.map((m) => ({ serviceId: m.id, serviceLabel: m.label }))
  }

  /** The Connect page's pickup location: what a booking without a location's own name uses. */
  get defaultPickupLocationName(): string {
    return this.config.pickupLocationName
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Token ${this.config.apiToken}`, Accept: 'application/json', ...extra }
  }

  private wire(): DelhiveryWire {
    return {
      id: this.id,
      baseUrl: this.baseUrl,
      headers: (extra) => this.headers(extra),
      fetchImpl: this.fetchImpl,
      lookupFetch: this.lookupFetch,
    }
  }

  private async getJson<T>(path: string, fetchImpl = this.fetchImpl): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      headers: this.headers(),
      fetchImpl,
    })
    return courierJson<T>(this.id, res)
  }

  private async postForm<T>(path: string, body: string): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      body,
      fetchImpl: this.fetchImpl,
    })
    return courierJson<T>(this.id, res)
  }

  private async postJson<T>(path: string, body: unknown): Promise<T> {
    const res = await courierFetch(this.id, `${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      fetchImpl: this.fetchImpl,
    })
    return courierJson<T>(this.id, res)
  }

  async checkServiceability(query: ServiceabilityQuery): Promise<Serviceability> {
    const data = await this.getJson<ServiceabilityResponse>(
      `/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(query.destinationPincode)}`,
      this.lookupFetch,
    )
    const entry = data.delivery_codes?.[0]?.postal_code

    /* An empty delivery_codes array is a successful lookup with a negative
       answer, not a failure. "We don't deliver there" is the truth and gets
       shown to the customer; a transport failure is our problem and gets a
       fallback. */
    if (!entry) {
      return {
        provider: this.id,
        serviceable: false,
        codAvailable: false,
        prepaidAvailable: false,
        minTransitDays: null,
        maxTransitDays: null,
        reason: 'Delhivery does not currently deliver to this PIN code.',
      }
    }
    if (delhiveryEmbargoed(entry)) {
      return {
        provider: this.id,
        serviceable: false,
        codAvailable: false,
        prepaidAvailable: false,
        minTransitDays: null,
        maxTransitDays: null,
        reason: 'Delhivery has this PIN code under embargo: it is not taking parcels there.',
        notServed: 'embargo',
      }
    }

    /* Only asked once the parcel is known to be deliverable. A transit time
       for a PIN code Delhivery does not serve is a round trip nobody reads. */
    const tat = await delhiveryTransitDays(
      this.wire(),
      query.originPincode,
      query.destinationPincode,
      this.config.mode ?? 'S',
    )

    return {
      provider: this.id,
      serviceable: true,
      codAvailable: isYes(entry.cod),
      prepaidAvailable: isYes(entry.pre_paid),
      /* Both ends carry Delhivery's own figure. Widening it into a range is
         the caller's decision, not the courier's. */
      minTransitDays: tat,
      maxTransitDays: tat,
      reason: null,
    }
  }

  /**
   * Delhivery's own price for the parcel (Invoice charges API: chargeable weight, both PIN
   * codes, Surface or Express, prepaid or COD), with its transit days. Null when Delhivery
   * gives no usable number; the rate table then shows the courier without a price.
   */
  async quoteRate(query: RateQuery): Promise<RateQuote | null> {
    const option = await quoteDelhiveryMode(this.wire(), query, this.config.mode ?? 'S')
    if (!option) return null
    const { pricePaise, minTransitDays, maxTransitDays } = option
    return { pricePaise, minTransitDays, maxTransitDays }
  }

  /** Surface and Express side by side, each with what Delhivery itemised. A mode Delhivery
   *  will not price on this route is left out; both failing throws, like `quoteRate`. */
  async quoteOptions(query: RateQuery): Promise<RateOption[]> {
    const quoted = await Promise.allSettled(
      MODES.map((m) => quoteDelhiveryMode(this.wire(), query, m.id)),
    )
    if (quoted.every((r) => r.status === 'rejected'))
      throw (quoted[0] as PromiseRejectedResult).reason
    return quoted.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []))
  }

  /** What one checkout quote asks at once: prices and transit days for Surface and Express,
   *  prepaid and COD (8), and the PIN code (1). */
  async openConnections(): Promise<void> {
    await openCourierConnections(this.baseUrl, 9)
  }

  async reserveWaybill(): Promise<string> {
    const data = await this.getJson<WaybillResponse>('/waybill/api/bulk/json/?count=1')
    const waybill = typeof data === 'string' ? data : (data?.waybill ?? data?.response ?? '')
    if (!waybill) throw new CourierError('bad_response', this.id, 'Delhivery returned no waybill.')
    return waybill
  }

  /** The exact JSON Delhivery's create endpoint wants (booking.ts). */
  buildShipmentPayload(input: CreateShipmentInput, waybill: string) {
    return delhiveryShipmentPayload(this.config, input, waybill)
  }

  async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
    const waybill = await this.reserveWaybill()
    const payload = this.buildShipmentPayload(input, waybill)
    const result = await this.postForm<CreateResponse>(
      '/api/cmu/create.json',
      `format=json&data=${encodeURIComponent(JSON.stringify(payload))}`,
    )

    /* Only the package's own waybill counts. On a refusal the one reserved above is dropped,
       never stored: Delhivery did not book anything on it. */
    const assigned = delhiveryBookedWaybill(result)
    if (!assigned) {
      const detail = delhiveryRefusal(result)
      if (NO_WAREHOUSE.test(detail)) {
        const name = payload.pickup_location.name
        throw new CourierError(
          'rejected',
          this.id,
          `Delhivery has no pickup location named "${name}". Open Delhivery One → Settings → Pickup locations, copy the name exactly (Test mode uses Delhivery's staging account, which has its own pickup locations), then paste it in Apps → Delhivery → Connect → Pickup location name, or in Settings → Locations → courier pickup.`,
          { detail: { code: 'no_pickup_location', pickupLocationName: name } },
        )
      }
      throw new CourierError('rejected', this.id, `Delhivery rejected the shipment: ${detail}`)
    }

    /* The packing slip needs the token, so it is never a browser link: the admin's label route
       asks `getLabel` server-side. */
    return { waybill: assigned, providerRef: assigned, labelViaProvider: true }
  }

  /** Reverse pickup payload: same create endpoint, `payment_mode: "Pickup"` (booking.ts). */
  buildReturnPayload(input: ReturnPickupInput, waybill: string) {
    return delhiveryReturnPayload(this.config, input, waybill)
  }

  /**
   * Book a reverse pickup. Delhivery's FAQ: "Reverse shipment will be
   * scheduled automatically so there is no requirement to create pickup
   * requests for those" (https://delhivery-express-api-doc.readme.io/reference/frequently-asked-questions),
   * so this is one create call and nothing else.
   */
  async createReturnPickup(input: ReturnPickupInput): Promise<CreateShipmentResult> {
    const waybill = await this.reserveWaybill()
    const payload = this.buildReturnPayload(input, waybill)
    const result = await this.postForm<CreateResponse>(
      '/api/cmu/create.json',
      `format=json&data=${encodeURIComponent(JSON.stringify(payload))}`,
    )
    const assigned = delhiveryBookedWaybill(result)
    if (!assigned) {
      throw new CourierError(
        'rejected',
        this.id,
        `Delhivery rejected the return pickup: ${delhiveryRefusal(result)}`,
      )
    }
    return { waybill: assigned, providerRef: assigned }
  }

  async track(waybill: string): Promise<Tracking> {
    const tracking = (await this.trackMany([waybill])).get(waybill)
    if (!tracking)
      throw new CourierError('bad_response', this.id, 'Delhivery has no record of this waybill.')
    return tracking
  }

  /**
   * Tracking for many waybills, `DELHIVERY_TRACK_BATCH` per call (`?waybill=a,b,c`). One call
   * per parcel ran into Delhivery's rate limit: 207 calls refused with 429 in 15 h (27 Nov 2026).
   * A waybill missing from the answer maps to null.
   */
  async trackMany(waybills: string[]): Promise<Map<string, Tracking | null>> {
    const unique = [...new Set(waybills.filter((w) => w.trim()))]
    const out = new Map<string, Tracking | null>(unique.map((w) => [w, null]))
    for (let i = 0; i < unique.length; i += DELHIVERY_TRACK_BATCH) {
      const batch = unique.slice(i, i + DELHIVERY_TRACK_BATCH)
      const data = await this.getJson<TrackResponse>(
        `/api/v1/packages/json/?waybill=${batch.map(encodeURIComponent).join(',')}`,
      )
      for (const item of data.ShipmentData ?? []) {
        const shipment = item.Shipment
        const awb = shipment?.AWB ?? (batch.length === 1 ? batch[0] : undefined)
        if (!shipment || !awb || !out.has(awb)) continue
        out.set(awb, delhiveryTracking(awb, shipment))
      }
    }
    return out
  }

  /** Cancel Order API; a refusal carries Delhivery's remark (see `cancelDelhivery`). */
  async cancel(waybill: string): Promise<void> {
    await cancelDelhivery(this.wire(), waybill)
  }

  async getLabel(waybill: string): Promise<ShippingLabelDocument> {
    return fetchDelhiveryLabel(this.wire(), waybill)
  }

  /** Label and pickup request: label-pickup.ts (no place named: the Connect page's). */
  async schedulePickup(input: SchedulePickupInput): Promise<SchedulePickupResult> {
    return requestDelhiveryPickup(
      this.wire(),
      input,
      input.pickupLocationName || this.config.pickupLocationName,
    )
  }

  /**
   * Asynchronous NDR Package Action API - `POST /api/p/update`
   * (https://delhivery-express-api-doc.readme.io/reference/asynchronous-ndr-package-action-api).
   * `RE-ATTEMPT` and `EDIT_DETAILS` (used for change-of-address) only accept a
   * shipment whose current scan is one of a fixed set of pending NDR codes;
   * Delhivery answers those from `act`/status, not from this call, so a
   * rejection here most often means the parcel already moved past NDR.
   * This API has no return: `rto` is refused, never sent as a reattempt. A
   * parcel goes back through the Cancel Order API (`cancel`, capability
   * `rto_after_pickup`), which Delhivery turns into a return after pickup.
   */
  async ndrAction(input: NdrActionInput): Promise<NdrActionResult> {
    if (input.action === 'rto') {
      throw new CourierError(
        'rejected',
        this.id,
        'Delhivery takes a return through Return to sender, not as a failed-delivery action.',
      )
    }
    const act = input.action === 'change_address' ? 'EDIT_DETAILS' : 'RE-ATTEMPT'
    const actionData: Record<string, string> = {}
    if (input.action === 'change_address') {
      if (input.name) actionData.name = input.name
      if (input.phone) actionData.phone = input.phone
      if (input.address) actionData.add = input.address
    }
    if (input.deferredDate) actionData.deferred_date = input.deferredDate
    if (input.comment) actionData.comment = input.comment
    const result = await this.postJson<NdrUpdateResponse>('/api/p/update', {
      data: [{ waybill: input.waybill, act, action_data: actionData }],
    })
    if (result.success === false) {
      throw new CourierError(
        'rejected',
        this.id,
        result.error || 'Delhivery rejected the NDR action.',
      )
    }
    return { accepted: true, providerRef: result.upl ?? result.UploadWbns }
  }

  /** Shared-secret check and the waybills a push names (webhook.ts); `track()` is re-run for each. */
  async parseWebhook(request: WebhookRequest): Promise<WebhookNotice[]> {
    return parseDelhiveryWebhook(this.id, this.config.webhookSecret, request)
  }

  /**
   * Checks the token against a PIN code that is certain to exist rather than
   * one the merchant typed, so a failure here always means the credential and
   * never a typo.
   */
  async verifyCredentials(): Promise<CredentialCheck> {
    try {
      await this.getJson<ServiceabilityResponse>('/c/api/pin-codes/json/?filter_codes=110001')
      return { ok: true, message: `Connected to Delhivery at ${this.baseUrl}.` }
    } catch (error) {
      if (error instanceof CourierError && error.kind === 'auth') {
        return {
          ok: false,
          message:
            'Delhivery rejected the token. Check it is the API token for this account, and that the base URL matches the environment it was issued for - a staging token fails against production.',
        }
      }
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Could not verify the Delhivery token.',
      }
    }
  }
}

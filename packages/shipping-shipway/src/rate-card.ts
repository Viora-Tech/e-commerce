/** SOURCE OF TRUTH: Shipway's rate card: `ShipwayRateCard` (asks `/getshipwaycarrierrates` with the decimal weight first, then once in whole kilograms, sharing identical asks in flight) and `rateOptions` (its rows as bookable options, COD fee and 18% GST included) / WHY: pricing apart from booking, so each file stays small / WHERE: `shipway.ts` `quoteOptions` */
import { logger } from '@commerce/observability/logging'
import { CourierError, type RateOption, type RateQuery } from '@commerce/shipping'
import { courierName, paiseOf, type RateCardRow, type RatesResponse } from './mapping'

/** One rate-card answer: `ok` when Shipway gave carriers and did not say it failed. */
type RateAsk = { ok: boolean; rows: RateCardRow[] }

/** A 4xx refusal or an odd body (maybe the decimal weight) is worth one whole-kg retry; a
 *  timeout, 5xx outage, rate limit or bad key is not. */
function retryableRateError(error: unknown): boolean {
  if (!(error instanceof CourierError)) return false
  if (error.kind === 'rejected' || error.kind === 'bad_response') return true
  return error.kind === 'unavailable' && error.status !== undefined && error.status < 500
}

export class ShipwayRateCard {
  /** Rate asks in flight by query string: checkout asks the same route several times at once. */
  private readonly inflight = new Map<string, Promise<RateAsk>>()

  constructor(
    private readonly provider: string,
    private readonly get: (path: string) => Promise<RatesResponse>,
  ) {}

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
  async ask(query: RateQuery): Promise<RateCardRow[]> {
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
    const route = { provider: this.provider, paymentType: params.get('paymentType') }

    let first: RateAsk
    try {
      first = await this.askAt(params, kg)
    } catch (error) {
      if (!retryableRateError(error) || wholeKg === kg) throw error
      first = { ok: false, rows: [] }
    }
    if (first.ok) {
      logger.info('shipway rate card answered', { ...route, weightForm: 'decimal', weightKg: kg })
      return first.rows
    }
    if (wholeKg === kg) return first.rows
    const second = await this.askAt(params, wholeKg)
    logger.info('shipway rate card answered', {
      ...route,
      weightForm: second.ok ? 'whole' : 'none',
      weightKg: wholeKg,
      decimalKg: kg,
    })
    return second.rows
  }

  /** One rate-card ask at a weight; identical asks in flight share one call. */
  private askAt(base: URLSearchParams, weightKg: number): Promise<RateAsk> {
    const params = new URLSearchParams(base)
    params.set('weight', String(weightKg))
    const key = params.toString()
    const running = this.inflight.get(key)
    if (running) return running
    const call = this.get(`/getshipwaycarrierrates?${key}`)
      .then((data): RateAsk => {
        const rows = Array.isArray(data.rate_card) ? data.rate_card : []
        const refused = data.success === false || /^(false|error|fail)/i.test(String(data.success))
        return { ok: rows.length > 0 && !refused, rows: refused ? [] : rows }
      })
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, call)
    return call
  }
}

/**
 * GST Shipway adds on top of its rate card. Its terms: "All fees shall be exclusive of taxes,
 * and Goods and Service tax ... shall be levied on every purchase/Service"; its shipping FAQ:
 * "applicable GST is added to shipping charges" (rate + COD fee + GST). The rate API's docs say
 * nothing about tax and its answer has no GST field (read 31 Dec 2026).
 */
export const SHIPWAY_GST_PERCENT = 18

/**
 * The rate card's rows as options, bookable by their `carrier_id`. 18% GST on the delivery
 * charge and COD fee is added as its own line, so the price is what the wallet pays and compares
 * fairly with couriers that quote incl. GST (Delhivery, ShipGlobal's same rule).
 */
export function rateOptions(rows: RateCardRow[], cod: boolean): RateOption[] {
  return rows.flatMap((r) => {
    const freight = paiseOf(r.delivery_charge)
    const id = r.carrier_id === undefined ? '' : String(r.carrier_id)
    if (!id || freight === null || freight <= 0) return []
    const codFee = cod ? Math.max(paiseOf(r.cod_charges) ?? 0, 0) : 0
    const name = courierName(r.courier_name)
    const weight = Number(r.charged_weight)
    const gst = Math.round(((freight + codFee) * SHIPWAY_GST_PERCENT) / 100)
    return [
      {
        serviceId: id,
        serviceLabel: name,
        carrier: name,
        pricePaise: freight + codFee + gst,
        minTransitDays: null,
        maxTransitDays: null,
        // A COD ask lists only carriers that collect cash; a prepaid one does not say.
        codAvailable: cod ? true : null,
        charges: [
          { kind: 'freight' as const, pricePaise: freight },
          ...(codFee > 0 ? [{ kind: 'cod' as const, pricePaise: codFee }] : []),
          { kind: 'gst' as const, pricePaise: gst },
        ],
        chargeableWeightGrams: Number.isFinite(weight) && weight > 0 ? weight * 1000 : null,
      },
    ]
  })
}

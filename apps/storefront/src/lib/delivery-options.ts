import 'server-only'
import { loadEnv } from '@commerce/config'
import {
  activeDeliveryConfig,
  activeShippingProviders,
  cartDeliveryParcels,
  cartItemFacts,
  cartKeyOf,
  cartLineKeys,
  cartParcelFor,
  DELIVERY_SNAPSHOT_TTL_SECONDS,
  type DeliveryChoice,
  type DeliveryQuoteSnapshot,
  type DeliveryResolveResult,
  deliverySnapshotKey,
  gatherProviderAnswers,
  landedAnswers,
  type ProviderAnswer,
  type QuoteCache,
  type QuoteParcel,
  quoteCartShipping,
  quoteDelivery,
  quoteParcelDeliveries,
  type ResolvedOption,
  recordCheckoutQuote,
  resolveParcelDeliveries,
  ruleGroups,
  ruleSplitter,
  type SnapshotParcel,
  shownPrices,
  toShippingPolicy,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import type { StoreTx } from '@commerce/db'
import { cacheGet, cacheSet, deliveryQuoteCache, sharedRedis } from '@commerce/queue'
import { type ParcelDatesByCard, parcelDatesByCard } from './delivery-cards'
import { loadShippingSettings } from './shipping'

export * from './delivery-cards'

/*
 * The Delivery options app at checkout: the cards come from the store's connected couriers
 * (`@commerce/core` delivery-options engine) instead of only the hand-typed zone rates. The
 * computed options are kept for 30 minutes under a quote id, and Pay prices the order from
 * that snapshot, never by calling couriers again.
 */

const env = () => loadEnv(process.env)

/** Quotes, the circuit breaker and each app's health, on the shared Redis. */
const redisCache = (): QuoteCache => deliveryQuoteCache(sharedRedis(env().REDIS_URL))

export type CheckoutDelivery = {
  quoteId: string
  status: DeliveryResolveResult['status']
  options: ResolvedOption[]
  /** The checkbox under the cards: offered and ticked, with what it adds. */
  insurance: { offered: boolean; on: boolean; pricePaise: number | null }
  /** A split cart: each parcel's own dates per card (`parcelDatesByCard`); empty for one. */
  parcelDates: ParcelDatesByCard
  /**
   * A split cart: each parcel's key and the variants in it, in parcel order (the order of
   * `ResolvedOption.parcelOptions`). Empty for one parcel. A key with a third part
   * (`loc:open:2`) is a parcel split by product rules.
   */
  parcels: Array<{ key: string; variantIds: string[] }>
}

async function readSnapshot(
  storeId: string,
  quoteId: string,
): Promise<DeliveryQuoteSnapshot | null> {
  return cacheGet<DeliveryQuoteSnapshot>(
    sharedRedis(env().REDIS_URL),
    deliverySnapshotKey(storeId, quoteId),
  )
}

type EngineBase = Parameters<typeof resolveParcelDeliveries>[0]
type Lines = Array<{ variantId: string; quantity: number }>
type Settings = Awaited<ReturnType<typeof loadShippingSettings>>

/** One parcel's engine cart: its value, billed weight (box included) and rule facts. */
async function parcelCart(
  tx: StoreTx,
  lines: Lines,
  valuePaise: number,
  boxes: Settings['boxPresets'],
) {
  /* Couriers bill the heavier of actual and volumetric weight: price the parcel the admin
     would book, box and packing included, not the bare products (#1546). Zone rates keep
     the cart's own weight (`zone.measure`). */
  const parcel = await cartParcelFor(tx, lines, boxes)
  const items = await cartItemFacts(
    tx,
    lines.map((l) => l.variantId),
  )
  return { parcel, cart: { valuePaise, weightGrams: parcel.billedGrams, items } }
}

/** The parcels of a cart that ships from more than one location; null for one (priced whole). */
async function splitParcels(
  tx: StoreTx,
  storeId: string,
  cartId: string,
  to: { pincode: string; stateCode: string },
  valuePaise: number,
  settings: Settings,
  storePincode: string,
): Promise<QuoteParcel[] | null> {
  const split = await cartDeliveryParcels(tx, storeId, cartId, {
    buyerState: to.stateCode,
    valuePaise,
    storePincode,
    boxPresets: settings.boxPresets,
  })
  if (split.length <= 1) return null
  return Promise.all(
    split.map(async (p) => ({
      key: p.key,
      lines: p.lines,
      originPincode: p.originPincode,
      valuePaise: p.valuePaise,
      weightGrams: p.parcel.billedGrams,
      dimensionsCm: p.parcel.dimensionsCm,
      cart: (await parcelCart(tx, p.lines, p.valuePaise, settings.boxPresets)).cart,
    })),
  )
}

/**
 * A one-location cart whose products' rules share no courier (`ruleGroups` on the answers it
 * already has): its one parcel, ready for `quoteParcelDeliveries` to split by rule. Null: keep
 * pricing it whole, as before.
 */
async function wholeCartToSplit(
  tx: StoreTx,
  storeId: string,
  cartId: string,
  to: { pincode: string; stateCode: string },
  whole: { valuePaise: number; parcel: Awaited<ReturnType<typeof cartParcelFor>> },
  cart: QuoteParcel['cart'],
  answers: readonly ProviderAnswer[],
  ctx: { config: EngineBase['config']; settings: Settings; origin: string },
): Promise<QuoteParcel | null> {
  if (!ruleGroups(ctx.config, cart.items, answers, whole.parcel.billedGrams)) return null
  const [one] = await cartDeliveryParcels(tx, storeId, cartId, {
    buyerState: to.stateCode,
    valuePaise: whole.valuePaise,
    storePincode: ctx.origin,
    boxPresets: ctx.settings.boxPresets,
    keepOne: true,
  })
  if (!one) return null
  // Asked from Settings › Shipping's PIN code, as the whole cart was.
  return {
    key: one.key,
    lines: one.lines,
    originPincode: ctx.origin,
    valuePaise: whole.valuePaise,
    weightGrams: whole.parcel.billedGrams,
    dimensionsCm: whole.parcel.dimensionsCm,
    cart,
  }
}

/** A repeat ask (the insurance tick): the snapshot's answers, parcel by parcel when split. */
async function fromSnapshot(
  tx: StoreTx,
  snap: DeliveryQuoteSnapshot,
  base: EngineBase,
  lines: Lines,
  valuePaise: number,
  boxes: Settings['boxPresets'],
): Promise<{
  result: DeliveryResolveResult
  answers: ProviderAnswer[]
  parcels: SnapshotParcel[] | null
}> {
  const split = snap.parcels && snap.parcels.length > 1 ? snap.parcels : null
  const parts = split ?? [{ lines, valuePaise, answers: snap.answers }]
  const carts = await Promise.all(
    parts.map(async (p) => ({
      cart: (await parcelCart(tx, p.lines, p.valuePaise, boxes)).cart,
      answers: p.answers,
    })),
  )
  return {
    result: resolveParcelDeliveries(base, carts, valuePaise),
    answers: snap.answers,
    parcels: split,
  }
}

/**
 * The delivery options for this cart and address, or null when the app is off (zone rates as
 * before). A repeat ask for the same cart and PIN code (the insurance tick) reuses the
 * snapshot's courier answers rather than asking again, and adds the prices it now shows.
 */
export async function checkoutDelivery(
  tx: StoreTx,
  storeId: string,
  cartId: string,
  to: { pincode: string; stateCode: string },
  /** `insure`: the shopper's tick (omitted until they touch it: each option's default). */
  opts: { insure?: boolean | undefined; quoteId?: string | null | undefined } = {},
): Promise<{
  delivery: CheckoutDelivery
  zone: Awaited<ReturnType<typeof quoteCartShipping>>
} | null> {
  const config = await activeDeliveryConfig(tx, storeId)
  if (!config) return null
  const zone = await quoteCartShipping({ storeId, tx }, cartId, to)
  if (!zone.measure) return null
  const settings = await loadShippingSettings(tx, storeId)
  const policy = toShippingPolicy(settings)
  const lines = await cartLineKeys(tx, cartId)
  const cartKey = cartKeyOf(lines, zone.measure.valuePaise)
  const previous = opts.quoteId ? await readSnapshot(storeId, opts.quoteId) : null
  const { shipping } = await registriesForStore(tx, storeId)
  const providers = activeShippingProviders(shipping, settings, env().SETTINGS_SECRET).providers
  // A courier switched off since that quote is not offered again from its old answer.
  const offered = new Set(providers.map((p) => p.id))
  const answered = previous
    ? [previous.answers, ...(previous.parcels ?? []).map((p) => p.answers)].flat()
    : []
  const reuse =
    previous &&
    answered.every((a) => offered.has(a.providerId)) &&
    previous.cartKey === cartKey &&
    previous.pincode === to.pincode &&
    previous.configVersion === config.version
      ? previous
      : null
  const base = { config, zone, policy, now: new Date(), insure: opts.insure }
  const valuePaise = zone.measure.valuePaise
  // A cart that ships from two locations is two labels: each parcel is priced and added up.
  const split = reuse
    ? null
    : await splitParcels(tx, storeId, cartId, to, valuePaise, settings, policy.originPincode)
  /* Products whose rules share no courier ship as separate parcels (owner, 21 Nov 2026): each
     parcel is split by rule after its first answers, and the new parcels are asked again. */
  const asParcels = (parcels: QuoteParcel[], known?: ProviderAnswer[][]) =>
    quoteParcelDeliveries({
      ...base,
      storeId,
      providers,
      providerSettings: settings.providers,
      cache: redisCache(),
      destinationPincode: to.pincode,
      orderValuePaise: valuePaise,
      parcels,
      known,
      splitByRule: ruleSplitter(tx, { cartId, config, boxPresets: settings.boxPresets }),
    }).then(({ result, parcels }) => ({
      result,
      answers: parcels[0]?.answers ?? [],
      parcels: parcels.length > 1 ? parcels : null,
    }))
  const wholeCart = async () => {
    const { parcel, cart } = await parcelCart(tx, lines, valuePaise, settings.boxPresets)
    const quoted = await quoteDelivery({
      ...base,
      cart,
      storeId,
      providers,
      providerSettings: settings.providers,
      cache: redisCache(),
      query: {
        originPincode: policy.originPincode,
        destinationPincode: to.pincode,
        valuePaise,
        weightGrams: parcel.billedGrams,
        dimensionsCm: parcel.dimensionsCm,
      },
    })
    const one = await wholeCartToSplit(
      tx,
      storeId,
      cartId,
      to,
      { valuePaise, parcel },
      cart,
      quoted.answers,
      { config, settings, origin: policy.originPincode },
    )
    return one ? asParcels([one], [quoted.answers]) : { ...quoted, parcels: null }
  }
  const priced = reuse
    ? await fromSnapshot(tx, reuse, base, lines, valuePaise, settings.boxPresets)
    : split
      ? await asParcels(split)
      : await wholeCart()
  const { result, answers, parcels } = priced
  // For the app page's "share of checkouts on backup"; a repeat ask (insurance tick) is not counted.
  if (!reuse) void recordCheckoutQuote(redisCache(), storeId, result)
  const quoteId = reuse?.quoteId ?? crypto.randomUUID()
  const snapshot: DeliveryQuoteSnapshot = {
    quoteId,
    cartKey,
    pincode: to.pincode,
    configVersion: config.version,
    answers,
    ...(parcels ? { parcels } : {}),
    shown: { ...(reuse?.shown ?? {}), ...shownPrices(result) },
    createdAt: reuse?.createdAt ?? new Date().toISOString(),
  }
  await cacheSet(
    sharedRedis(env().REDIS_URL),
    deliverySnapshotKey(storeId, quoteId),
    snapshot,
    DELIVERY_SNAPSHOT_TTL_SECONDS,
  )
  // The tick under the cards: the first option that offers it says what it adds.
  const offering = result.options.find((o) => o.insurance.offered)
  return {
    zone,
    delivery: {
      quoteId,
      status: result.status,
      options: result.options,
      insurance: {
        offered: offering !== undefined,
        on: offering?.insurance.on ?? false,
        pricePaise: offering?.insurance.extraPaise ?? offering?.insurance.pricePaise ?? null,
      },
      parcelDates: parcelDatesByCard(result, parcels?.map((p) => p.key) ?? null),
      parcels:
        parcels?.map((p) => ({ key: p.key, variantIds: p.lines.map((l) => l.variantId) })) ?? [],
    },
  }
}

/** A cart split by product rules: the courier picked per parcel, as Pay's form sends it. */
export type ParcelKeysForm = { parcelRouteKeys?: Array<string | null> | undefined }

/** The per-parcel picks from the form, cleaned (strings or null, at most 20). */
export function cleanParcelKeys(raw: unknown): Pick<DeliveryChoice, 'parcelRouteKeys'> {
  if (!Array.isArray(raw)) return {}
  const keys = raw.slice(0, 20).map((k) => (typeof k === 'string' ? k.slice(0, 120) : null))
  return { parcelRouteKeys: keys }
}

/**
 * What `placeOrder` prices the shopper's choice from: the snapshot when it still matches the
 * cart and PIN code, else the answers read from cache only (no live courier call while
 * placing the order). Null when the app is off.
 */
export async function deliveryForOrder(
  tx: StoreTx,
  storeId: string,
  cartId: string,
  to: { pincode: string; stateCode: string },
  choice: (DeliveryChoice & { quoteId: string | null }) | null,
): Promise<{
  choice: DeliveryChoice
  answers: ProviderAnswer[]
  shown: Record<string, number> | null
  parcels: SnapshotParcel[] | null
  /** Couriers that answered after checkout stopped waiting, per parcel (cost only). */
  late?: ProviderAnswer[][] | null
} | null> {
  if (!choice) return null
  const config = await activeDeliveryConfig(tx, storeId)
  if (!config) return null
  const { quoteId, ...picked } = choice
  const snapshot = quoteId ? await readSnapshot(storeId, quoteId) : null
  const zone = await quoteCartShipping({ storeId, tx }, cartId, to)
  const lines = await cartLineKeys(tx, cartId)
  const cartKey = zone.measure ? cartKeyOf(lines, zone.measure.valuePaise) : ''
  if (snapshot && snapshot.cartKey === cartKey && snapshot.pincode === to.pincode) {
    return {
      choice: picked,
      answers: snapshot.answers,
      shown: snapshot.shown,
      parcels: snapshot.parcels ?? null,
      late: await landedAnswers(
        redisCache(),
        snapshot.parcels?.map((p) => p.answers) ?? [snapshot.answers],
      ),
    }
  }
  const settings = await loadShippingSettings(tx, storeId)
  const policy = toShippingPolicy(settings)
  const { shipping } = await registriesForStore(tx, storeId)
  const providers = activeShippingProviders(shipping, settings, env().SETTINGS_SECRET).providers
  const valuePaise = zone.measure?.valuePaise ?? 0
  // Split by location (and by rule) as checkout would, read from cache only (no courier call at Pay).
  const split = await splitParcels(
    tx,
    storeId,
    cartId,
    to,
    valuePaise,
    settings,
    policy.originPincode,
  )
  const cachedParcels = async (parcels: QuoteParcel[], known?: ProviderAnswer[][]) => {
    const quoted = await quoteParcelDeliveries({
      config,
      zone,
      policy,
      now: new Date(),
      storeId,
      providers,
      providerSettings: settings.providers,
      cache: redisCache(),
      cacheOnly: true,
      destinationPincode: to.pincode,
      orderValuePaise: valuePaise,
      parcels,
      known,
      splitByRule: ruleSplitter(tx, { cartId, config, boxPresets: settings.boxPresets }),
    })
    return {
      choice: picked,
      answers: quoted.parcels[0]?.answers ?? [],
      shown: null,
      parcels: quoted.parcels.length > 1 ? quoted.parcels : null,
    }
  }
  if (split) return cachedParcels(split)
  // The same billed weight and box checkout asked with, so the cached answers are found.
  const parcel = await cartParcelFor(tx, lines, settings.boxPresets)
  const answers = await gatherProviderAnswers(
    providers,
    {
      originPincode: policy.originPincode,
      destinationPincode: to.pincode,
      weightGrams: parcel.billedGrams,
      dimensionsCm: parcel.dimensionsCm,
      valuePaise,
      wantCod: true,
    },
    { storeId, cache: redisCache(), cacheOnly: true, providerSettings: settings.providers },
  )
  const { cart } = await parcelCart(tx, lines, valuePaise, settings.boxPresets)
  const one = await wholeCartToSplit(
    tx,
    storeId,
    cartId,
    to,
    { valuePaise, parcel },
    cart,
    answers,
    {
      config,
      settings,
      origin: policy.originPincode,
    },
  )
  if (one) return cachedParcels([one], [answers])
  // A changed cart was never shown a price: it is charged what the cached answers say.
  return { choice: picked, answers, shown: null, parcels: null }
}

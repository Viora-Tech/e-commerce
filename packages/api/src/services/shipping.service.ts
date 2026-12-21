import {
  activeProviderById,
  applyTracking,
  type CreateShipmentOptions,
  cancelBlock,
  cancelShipment,
  connectedProviderById,
  createShipmentForOrder,
  decryptShippingSettings,
  estimateForStore,
  FulfillmentOnHold,
  isCourierInactive,
  isKeyedLabelUrl,
  labelOnDemand,
  markShipmentCancelled,
  mergeMaskedSecrets,
  orderNumberLabel,
  parseShippingSettings,
  pickupMissed,
  primaryShippingProvider,
  type RateLimitRule,
  readShippingLabel,
  rechargeOf,
  recordProviderActivity,
  returnShipmentToBooked,
  returnShipmentToSender,
  SerialError,
  ShipmentActionRefused,
  ShipmentNotCancellable,
  ShipmentNotOnPickup,
  type ShippingRegistry,
  type ShippingSettings,
  shipmentLabelUrl,
  TrackingEditRefused,
  trackingEditable,
  updateShipmentTracking,
} from '@commerce/core'
import { getRegistries } from '@commerce/core/registries'
import { dayKey } from '@commerce/dates'
import type { StoreTx } from '@commerce/db'
import { location, order, shipment, shipmentPickup, store } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { CourierError, describeCourierFailureForStaff, isValidPincode } from '@commerce/shipping'
import { ORPCError } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { pickupByCourier, pickupHeldByCourier } from './courier-pickup'
import { fetchPublicLabel } from './label-link'
import { serialRefusal } from './serials.service'

/** `store.shipping` as stored, under a row lock, for code about to write it back. */
export async function lockStoreShipping(tx: StoreTx, storeId: string): Promise<unknown> {
  const [s] = await tx
    .select({ shipping: store.shipping })
    .from(store)
    .where(eq(store.id, storeId))
    .for('update')
  return s?.shipping
}

export async function updateStoreShipping(tx: StoreTx, storeId: string, shipping: unknown) {
  const [s] = await tx.update(store).set({ shipping }).where(eq(store.id, storeId)).returning()
  return s ?? null
}

/**
 * The settings to save with an honest ship-from PIN code (audit #66). The parser fills 110001
 * when none was saved, and saving wrote that placeholder back, so a store that never set its
 * PIN looked set (Store health, Dispatch). Unless the merchant set it, the default warehouse's
 * PIN code is used, else none is saved.
 */
export async function withOrigin<P extends { originPincode: string }, S extends { policy: P }>(
  tx: StoreTx,
  settings: S,
  set: boolean,
): Promise<S | (Omit<S, 'policy'> & { policy: Omit<P, 'originPincode'> })> {
  if (set) return settings
  const [home] = await tx
    .select({ pincode: location.pincode })
    .from(location)
    .where(and(eq(location.isDefault, true), eq(location.active, true)))
  const pincode = home?.pincode?.trim()
  if (pincode && isValidPincode(pincode)) {
    return { ...settings, policy: { ...settings.policy, originPincode: pincode } }
  }
  const { originPincode: _placeholder, ...policy } = settings.policy
  return { ...settings, policy }
}

/**
 * A booking made in a courier's own panel names the app it was booked in; that app must be
 * connected, so the worker's tracking poll can follow the AWB (#1490).
 */
export async function assertCourierConnected(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  providerId: string,
): Promise<void> {
  const settings = await loadShippingSettings(tx, storeId)
  if (!connectedProviderById(registry, settings, secret, providerId)) {
    throw new ORPCError('BAD_REQUEST', { message: 'That courier app is not connected.' })
  }
}

export async function loadShippingSettings(
  tx: StoreTx,
  storeId: string,
): Promise<ShippingSettings> {
  const [s] = await tx.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId))
  return parseShippingSettings(s?.shipping)
}

/** The order's latest shipment (a re-ship after RTO is newer than the parcel that came back). */
/** The merchant's own "try a PIN" panel: the same composition the storefront uses. */
export async function tryEstimate(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  pincode: string,
) {
  const settings = await loadShippingSettings(tx, storeId)
  return estimateForStore({ registry, settings, secret, pincode })
}

/** Ask the store's primary courier whether its saved credentials work. */
export async function verifyShippingCredentials(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
) {
  const provider = primaryShippingProvider(
    registry,
    await loadShippingSettings(tx, storeId),
    secret,
  )
  if (!provider) return { ok: false, message: 'No courier is enabled.' }
  return provider.verifyCredentials()
}

/** Five attempts every five minutes: generous for a merchant retyping a typo'd token,
 *  tight enough to stop a credential-guessing loop against a real courier account. */
export const TEST_CONNECTION_RULE: RateLimitRule = { limit: 5, windowMs: 5 * 60_000 }

/** The app's own words for why a test connection failed. The courier's raw error never reaches the UI. */
function describeConnectionError(label: string, error: unknown): string {
  if (error instanceof CourierError) {
    if (error.kind === 'auth')
      return `${label} didn't accept this token. Generate a fresh one from ${label} One → Settings → API Setup and paste it in within 5 minutes - it's only shown once.`
    if (error.kind === 'timeout')
      return `${label} did not answer in time. Check your internet connection and try again.`
    if (error.kind === 'rate_limited')
      return `${label} is rate limiting requests right now. Wait a minute and try again.`
    if (error.kind === 'unavailable')
      return `Could not reach ${label} right now. Try again in a moment.`
    return `${label} sent back something we didn't expect. Try again in a moment.`
  }
  return error instanceof Error ? error.message : `Could not test the ${label} connection.`
}

/**
 * The Connect page's "Test connection" button. Takes the form's current field
 * values - a masked secret (••••1234) means "use what's already saved" - so
 * the merchant can test before saving. Validates them with the courier's own
 * factory, then makes exactly one harmless read-only call (a serviceability
 * lookup for the origin PIN, against itself) to prove the token and account
 * actually work. Never books a shipment, never logs or returns the token.
 */
type PickupLocationOption = {
  name: string
  city?: string | undefined
  pincode?: string | undefined
}

type ListsPickupLocations = {
  listPickupLocations(): Promise<
    Array<{ name: string; city?: string | undefined; pincode?: string | undefined }>
  >
}

function hasListPickupLocations(provider: unknown): provider is ListsPickupLocations {
  return (
    typeof provider === 'object' &&
    provider !== null &&
    typeof (provider as ListsPickupLocations).listPickupLocations === 'function'
  )
}

export async function testShippingConnection(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  providerId: string,
  rawFields: Record<string, string>,
): Promise<
  | { ok: true; message: string; pickupLocations?: PickupLocationOption[] }
  | { ok: false; message: string }
> {
  const factory = registry.get(providerId)
  if (!factory) return { ok: false, message: 'This courier is not available.' }

  const stored = decryptShippingSettings(await loadShippingSettings(tx, storeId), secret).providers[
    providerId
  ]
  const kept = mergeMaskedSecrets(stored ?? {}, rawFields)
  if (!kept.ok)
    return {
      ok: false,
      message:
        'To change where this connects, type the secret again (it is not reused for a new address).',
    }
  const merged = kept.merged

  const built = registry.create(providerId, merged)
  if (!built.ok) return { ok: false, message: built.errors.join(', ') }

  const pincode = merged.originPincode?.trim()
  if (!pincode || !isValidPincode(pincode)) {
    return { ok: false, message: 'Enter a valid 6-digit origin PIN code first.' }
  }

  /* An export-only courier (DHL Express, FedEx) has no answer for an Indian PIN code, so its
     own read-only check (a token or a rate lookup abroad) stands in for the serviceability one. */
  if (built.provider.coverage === 'international') {
    const check = await built.provider.verifyCredentials()
    return check.ok ? { ok: true, message: check.message } : { ok: false, message: check.message }
  }

  try {
    const result = await built.provider.checkServiceability({
      originPincode: pincode,
      destinationPincode: pincode,
    })
    if (!result.serviceable) {
      return {
        ok: false,
        message: `${factory.label} accepted the token, but does not currently serve PIN ${pincode}. Double check the origin PIN code.`,
      }
    }
    // The PIN code lookup did not use the credentials (DTDC), so prove them separately.
    if (factory.serviceabilityWithoutCredentials) {
      const check = await built.provider.verifyCredentials()
      if (!check.ok) return { ok: false, message: check.message }
    }
    // A cheap bonus lookup: only RapidShyp exposes this today (Fetch Pickup Location API), and
    // failing to fetch it never fails the connection test itself - the Connect page just keeps
    // the free-text field instead of showing a dropdown.
    let pickupLocations: PickupLocationOption[] | undefined
    if (hasListPickupLocations(built.provider)) {
      pickupLocations = await built.provider.listPickupLocations().catch(() => undefined)
    }
    return {
      ok: true,
      message: `Connected - ${factory.label} serves ${pincode}.`,
      ...(pickupLocations?.length ? { pickupLocations } : {}),
    }
  } catch (error) {
    return { ok: false, message: describeConnectionError(factory.label, error) }
  }
}

/** Courier failures become BAD_REQUEST with the app's wording; the courier's never reaches the UI raw. */
const courierToRpc = (err: unknown): never => {
  if (err instanceof SerialError) serialRefusal(err)
  if (err instanceof ShipmentActionRefused) {
    throw new ORPCError('PRECONDITION_FAILED', { message: err.message })
  }
  if (err instanceof FulfillmentOnHold) {
    throw new ORPCError('PRECONDITION_FAILED', { message: err.message })
  }
  if (err instanceof ShipmentNotCancellable) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: err.message,
      data: { block: err.block },
    })
  }
  if (err instanceof CourierError) {
    const detail = describeCourierFailureForStaff(err)
    logger.warn('courier booking failed', { ...err, detail }) // kind, provider, status, reason
    /* A refusal the admin explains with facts (the pickup location name sent) carries them. */
    if (err.detail) {
      throw new ORPCError('BAD_REQUEST', {
        message: detail,
        data: { ...err.detail, provider: err.provider },
      })
    }
    throw new ORPCError('BAD_REQUEST', { message: detail })
  }
  throw err
}

/** Book one order (or one of its parcels) with the courier the merchant picked; without a
 *  pick, the store's first courier, as before the Create shipment flow. */
export async function bookShipment(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  orderId: string,
  choice: CreateShipmentOptions & { providerId?: string | undefined } = {},
) {
  const { providerId, ...options } = choice
  const settings = await loadShippingSettings(tx, storeId)
  const provider = providerId
    ? activeProviderById(registry, settings, secret, providerId)
    : primaryShippingProvider(registry, settings, secret)
  if (!provider)
    throw new ORPCError('PRECONDITION_FAILED', {
      message: providerId
        ? isCourierInactive(settings, providerId)
          ? `${registry.get(providerId)?.label ?? providerId} is switched off. Pick another courier, or switch it on first.`
          : `Courier ${providerId} is no longer connected. Pick another one.`
        : 'Enable a courier in Settings › Shipping first.',
    })
  const row = await createShipmentForOrder({ storeId, tx }, provider, orderId, options).catch(
    courierToRpc,
  )
  await noteShipmentBooked(tx, storeId, provider.id, orderId)
  return row
}

/** "Booked shipment for #1187" as the courier app's last activity on the Installed apps list. */
export async function noteShipmentBooked(
  tx: StoreTx,
  storeId: string,
  providerId: string,
  orderId: string,
): Promise<void> {
  const label = await orderNumberLabel(tx, orderId)
  await recordProviderActivity(
    tx,
    storeId,
    getRegistries().owners,
    'shipping',
    providerId,
    label ? `Booked shipment for ${label}` : 'Booked a shipment',
  )
}

export async function refreshShipmentTracking(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
) {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND')
  const provider = connectedProviderById(
    registry,
    await loadShippingSettings(tx, storeId),
    secret,
    row.provider,
  )
  if (!provider) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: `Courier ${row.provider} is no longer enabled.`,
    })
  }
  const tracking = await provider.track(row.waybill).catch(courierToRpc)
  return applyTracking({ storeId, tx }, shipmentId, tracking)
}

/** Whether the courier app declares a cancel over its API. */
const courierCancels = (registry: ShippingRegistry, providerId: string): boolean =>
  registry.get(providerId)?.capabilities.includes('cancel') ?? false

/** Whether the courier turns a cancel after pickup into a return (RTO): `rto_after_pickup`. */
export const courierReturns = (registry: ShippingRegistry, providerId: string): boolean =>
  registry.get(providerId)?.capabilities.includes('rto_after_pickup') ?? false

/**
 * Cancel a booked label with its courier: refused once the courier collected it (`cancelBlock`),
 * the order timeline names who did it, and the items are unpacked (back to Unfulfilled and in
 * stock) to be booked again.
 */
export async function cancelStoreShipment(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
  author: string | null = null,
) {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND')
  const provider = connectedProviderById(
    registry,
    await loadShippingSettings(tx, storeId),
    secret,
    row.provider,
  )
  if (!provider) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: `Courier ${row.provider} is no longer enabled.`,
    })
  }
  return cancelShipment({ storeId, tx }, provider, shipmentId, {
    author,
    courierCancels: courierCancels(registry, row.provider),
  }).catch(courierToRpc)
}

/** The courier app behind a booked shipment, or a refusal when that courier is switched off. */
async function providerForShipment(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
) {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND')
  const provider = connectedProviderById(
    registry,
    await loadShippingSettings(tx, storeId),
    secret,
    row.provider,
  )
  if (!provider) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: `Courier ${row.provider} is no longer enabled.`,
    })
  }
  return { row, provider }
}

/**
 * "Return to sender (RTO)" after pickup: the courier is asked, the parcel moves to RTO. Refused
 * up front for a courier without `rto_after_pickup` (`CourierTakesNoRto`).
 */
export async function sendBackStoreShipment(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
  author: string | null = null,
) {
  const { row, provider } = await providerForShipment(tx, storeId, registry, secret, shipmentId)
  return returnShipmentToSender({ storeId, tx }, provider, shipmentId, {
    author,
    courierCancels: courierCancels(registry, row.provider),
    courierReturns: courierReturns(registry, row.provider),
  }).catch(courierToRpc)
}

/** "Already cancelled on the courier's app": recorded here only, nothing sent to the courier. */
export async function markStoreShipmentCancelled(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  shipmentId: string,
  author: string | null = null,
) {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND')
  return markShipmentCancelled({ storeId, tx }, shipmentId, {
    author,
    courierLabel: registry.get(row.provider)?.label ?? row.provider,
  }).catch(courierToRpc)
}

/** "Move back to Booked": the parcel leaves its pickup and manifest; the label stays live. */
export async function returnStoreShipmentToBooked(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  shipmentId: string,
  author: string | null = null,
) {
  const [row] = await tx
    .select({ provider: shipment.provider })
    .from(shipment)
    .where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND')
  // A courier that scheduled its own pickup at booking is refused (`PickupScheduledByCourier`).
  const byCourier = pickupByCourier(registry, row.provider)
  return returnShipmentToBooked({ storeId, tx }, shipmentId, {
    author,
    pickupByCourier: byCourier,
  }).catch((err) => {
    if (err instanceof ShipmentNotOnPickup) {
      throw new ORPCError('PRECONDITION_FAILED', { message: err.message })
    }
    return courierToRpc(err)
  })
}

/**
 * One booked shipment as its details view shows it (order page, Shipments drawer): the row with
 * the label link the admin may open (never a courier link that needs the key), the courier's
 * name, the pickup it was put on, and whether it can still be cancelled (and why not).
 */
export async function describeShipment(
  tx: StoreTx,
  registry: ShippingRegistry,
  row: typeof shipment.$inferSelect,
) {
  const [pickup] = row.pickupId
    ? await tx
        .select({
          date: shipmentPickup.scheduledFor,
          timeFrom: shipmentPickup.timeFrom,
          status: shipmentPickup.status,
        })
        .from(shipmentPickup)
        .where(eq(shipmentPickup.id, row.pickupId))
    : []
  const missed = pickupMissed(row, pickup ?? null, dayKey(new Date()))
  return {
    ...row,
    labelUrl: shipmentLabelUrl(row),
    providerLabel: registry.get(row.provider)?.label ?? row.provider,
    /* Entered by hand (no courier app behind it): the timeline says "Tracking added". */
    enteredByHand: !registry.get(row.provider),
    /* Hand-entered while live; courier-booked while on its way (a courier may re-assign the AWB). */
    canEditTracking: trackingEditable(row.status, !!registry.get(row.provider)),
    pickup: pickup ?? null,
    /* Still at the store, not on a pickup yet or its pickup was missed, and the courier takes requests. */
    pickupMissed: missed,
    /* A courier that books its own pickup (RapidShyp) is asked again only while the parcel has
       none, the courier having refused it at booking; once on one, never (owner, 23 Nov 2026). */
    canRequestPickup:
      (!row.pickupId || (missed && !pickupByCourier(registry, row.provider))) &&
      row.status === 'created' &&
      (registry.get(row.provider)?.capabilities.includes('pickup') ?? false),
    /* The courier's name when it scheduled the parcel's pickup at booking: only Cancel shipment stops it. */
    pickupByCourier: pickupHeldByCourier(registry, row.provider, row.pickupId),
    cancelBlock: cancelBlock(row, { courierCancels: courierCancels(registry, row.provider) }),
    /* After pickup, before delivery: the courier takes "Return to sender (RTO)" over its API.
       Otherwise the admin says to ask the courier for an RTO in its own panel. */
    courierReturns: courierReturns(registry, row.provider),
    /* The courier billed more than booked, or at a higher weight than sent (its re-weigh). */
    recharge: rechargeOf(row),
  }
}

export type ShipmentDetails = Awaited<ReturnType<typeof describeShipment>>

/** One shipment by id as its details view shows it. */
export async function shipmentDetails(
  tx: StoreTx,
  registry: ShippingRegistry,
  shipmentId: string,
): Promise<ShipmentDetails> {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Shipment not found.' })
  return describeShipment(tx, registry, row)
}

/**
 * "Edit tracking": a new tracking number, courier or link. A courier-booked shipment may be
 * corrected while on its way (core's `trackingEditable`). Returns the details view again.
 */
export async function editShipmentTracking(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  shipmentId: string,
  input: { waybill: string; courier?: string | undefined; trackingUrl?: string | undefined },
  author: string,
): Promise<ShipmentDetails> {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Shipment not found.' })
  const courierBooked = !!registry.get(row.provider)
  const r = await updateShipmentTracking({ storeId, tx }, shipmentId, input, author, {
    courierBooked,
  }).catch((err: unknown) => {
    if (err instanceof TrackingEditRefused) {
      throw new ORPCError('BAD_REQUEST', { message: err.message })
    }
    throw err
  })
  return describeShipment(tx, registry, r.shipment)
}

/**
 * A courier's label error in the words staff know: the order number in place of the waybill.
 * "for AWB 9076..." keeps the AWB beside the number ("for #2576 (AWB 9076...)"), so the
 * message never calls the order number an AWB (order 2576, 12 Dec 2026).
 */
function staffLabelMessage(message: string, waybill: string, orderNumber: number | string) {
  const awb = `AWB ${waybill}`
  return message.includes(awb)
    ? message.replaceAll(awb, `#${orderNumber} (${awb})`)
    : message.replaceAll(waybill, `#${orderNumber}`)
}

/**
 * The label PDF behind the admin's `/api/shipments/<id>/label`: the copy kept in the store's
 * private storage (Blue Dart, DTDC, DHL Express, FedEx), else the courier's own, fetched here
 * server-side with the store's saved key (Delhivery's packing slip, including rows booked before
 * this route existed). Null when neither has one.
 */
export async function shipmentLabelFile(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
): Promise<Uint8Array | null> {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) return null
  const stored = await readShippingLabel({ storeId, tx }, shipmentId).catch(() => null)
  if (stored) return stored
  const provider = connectedProviderById(
    registry,
    await loadShippingSettings(tx, storeId),
    secret,
    row.provider,
  )
  if (!provider?.getLabel) return null
  try {
    return (
      await provider.getLabel(row.waybill, { waybill: row.waybill, providerRef: row.providerRef })
    ).body
  } catch (error) {
    /* An on-demand courier (RapidShyp) that could not hand it over now: the public link kept
       from booking, when there is one. */
    const saved = row.labelUrl
    if (labelOnDemand(row.provider) && saved?.startsWith('https://') && !isKeyedLabelUrl(saved)) {
      const bytes = await fetchPublicLabel(saved).catch(() => null)
      if (bytes) return bytes
    }
    // "Delhivery has no label for #2503 yet": the order number staff know, not the waybill.
    if (error instanceof CourierError && error.message.includes(row.waybill)) {
      const [o] = await tx
        .select({ number: order.number })
        .from(order)
        .where(eq(order.id, row.orderId))
      if (o) {
        return courierToRpc(
          new CourierError(
            error.kind,
            error.provider,
            staffLabelMessage(error.message, row.waybill, o.number),
            { detail: error.detail, status: error.status, reason: error.reason },
          ),
        )
      }
    }
    return courierToRpc(error)
  }
}

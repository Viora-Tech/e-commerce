import type { ShippingCapability } from '@commerce/shipping'

/**
 * What the admin shows in the browser about Shipway, with no adapter code behind it. The adapter
 * imports `@commerce/shipping`, whose webhook check uses `node:crypto`, so client components
 * import from `/client` instead of the package root.
 */

/** What this adapter can do, read from Shipway's API docs (apidocs.shipway.com, read 18 Dec
 *  2026). Not tried on a live account yet: Shipway has no test mode. NDR actions exist in the docs
 *  (Ndr/ReAttempt, Ndr/RTO) but need Shipway's order id per AWB and are not wired yet. */
export const SHIPWAY_CAPABILITIES: ShippingCapability[] = [
  'serviceability',
  'rates',
  'create_shipment',
  'label',
  'pickup',
  'manifest',
  'tracking',
  'webhook',
  'cancel',
  'reverse_pickup',
]

/**
 * Shipway's insurance on API bookings, as the owner was told by Shipway (17 Dec 2026): automatic,
 * free for a shipment worth up to ₹2,500, then about 0.75% + 18% GST of the full value, for a
 * shipment worth up to ₹50,000. Not in Shipway's API docs; check it on the first real parcel.
 */
export const SHIPWAY_INSURANCE = {
  freeUpToPaise: 250_000,
  bps: 75,
  capPaise: 5_000_000,
} as const

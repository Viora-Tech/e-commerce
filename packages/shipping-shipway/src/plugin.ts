import { courierAppBar, definePlugin } from '@commerce/plugins'
import { shipwayFactory } from './factory'

/**
 * Listed in commerce.config.ts; a store installs it from Admin -> Apps, then connects its own
 * Shipway account from the app's Connect page (`/apps/shipway/connect`). Works alongside every
 * other courier app in the shared Shipments workspace (Orders -> Shipments) and as a route in
 * the Delivery options app. No `tested` flag: Shipway has no test mode, so the admin shows the
 * "Untested" badge until the owner confirms a real parcel end to end.
 */
export const shipwayPlugin = definePlugin({
  id: 'shipway',
  name: 'Shipway',
  version: '0.1.0',
  kind: 'connection',
  category: 'shipping',
  company: 'Shipway',
  description:
    'Courier rates, bookings with labels, pickups, returns and tracking across Shipway’s couriers.',
  listing: {
    tagline: 'Multi-courier rates, labels, pickups, returns and tracking.',
    highlights: [
      'Rates from every Shipway courier',
      'Labels, manifests and pickups',
      'Return pickups and live tracking',
    ],
    guide: '/merchant-guide/apps/couriers',
    worksWith: [
      'The Shipments workspace, beside any other courier you install',
      'The Delivery options app, as courier routes at checkout',
    ],
    keywords: ['courier', 'shipping', 'aggregator', 'shipway'],
  },
  access: {
    resources: [
      {
        resource: 'orders',
        level: 'read-write',
        why: 'Reads orders to book pickups; tracking marks them delivered',
      },
      {
        resource: 'shipments',
        level: 'read-write',
        why: 'Creates shipments, prints labels, tracks parcels',
      },
      {
        resource: 'customers',
        level: 'read',
        why: 'Name, phone, email and address, for the parcel only',
      },
      { resource: 'products', level: 'read', why: 'Weight and size, for courier rates' },
    ],
    shares: [
      {
        when: 'Sent per shipment',
        what: 'Ship-to name, address, phone and email, item names, SKUs and prices, parcel weight and size and the cash to collect on COD',
      },
    ],
  },
  provides: { shipping: [shipwayFactory] },
  // The tracking pill and in-transit count, like Delhivery's app bar.
  appBar: (ctx) => courierAppBar('shipway')(ctx),
  admin: {
    icon: 'Truck',
    pages: [
      { path: '', title: 'Shipway', navLabel: 'Overview', icon: 'Truck' },
      { path: 'connect', title: 'Connect Shipway', navLabel: 'Connect', icon: 'Settings' },
    ],
  },
})

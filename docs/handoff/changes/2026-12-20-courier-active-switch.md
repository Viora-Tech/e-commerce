# Switch a courier off without disconnecting it

Owner, 20 Dec: "can I deactivate Delhivery, RapidShyp etc. like my payment gateways?"

- `store.shipping.inactive: string[]` (JSON, no migration): connected couriers that are off. They
  stay in `enabled`, unlike a gateway, because booked parcels still need them.
  `packages/core/src/shipping/courier-active.ts` owns the switch and its warnings.
- The resolvers now say which they are for, and the old names are gone so a new caller must choose:
  - **New work:** `activeShippingProviders`, `activeProviderById`, `primaryShippingProvider`,
    `domesticShippingProvider`. Checkout quotes and PIN estimates, "calculated by courier" rates,
    Create shipment, bulk booking, the booking rule, order push, return pickups, RTO re-ship, Try a
    PIN, market coverage, Store health.
  - **Parcels already booked:** `connectedShippingProviders`, `connectedProviderById`. Tracking poll,
    webhooks, refresh, cancel, return to sender, NDR, labels, pickups and manifests, weight
    disputes, courier charges and bills, wallets, taking a pushed order back, an AWB typed by hand,
    inbound shipment tracking.
- Delivery options: `toShippingPolicy` passes `couriersOff` to the engine. A rule or option that
  wanted a switched off courier falls back as when a courier gives no price (Standard at the store's
  own rate). It never makes a PIN code every active courier refuses look deliverable.
- A quote snapshot with a switched off courier's answer is not reused; checkout asks again. An order
  already shown that price is still taken, and booking it offers the fallback ("not offered").
- API: `store.courierStates` (`settings.read`) and `store.setCourierActive` (`settings.manage`).
  `store.updateShipping` ignores `inactive`, so a stale form cannot switch a courier.
  Uninstalling or disconnecting a courier forgets that it was off.
- Admin: "New orders" card with the switch on every courier app page; "Your couriers" in Settings ›
  Shipping and delivery › Which courier ships; chip "Off" in Installed apps, on Connect, on the
  Delivery options overview and on rules that name it. Switching off asks first and warns when it is
  the last active courier, the only one for cash on delivery, the only one a rule or option can use,
  the one pricing a calculated rate, or the one the booking rule names.
- Manifests: recorded under the parcels' own courier, not the store's first one.

"Takes cash on delivery" in the warning means: the store allows COD, the courier delivers in India,
and (India Post) its own COD switch is on. Couriers have no such flag of their own.

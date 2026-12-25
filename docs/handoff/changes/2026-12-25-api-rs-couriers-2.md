# api-rs couriers, round 2 (unswept)

Run against this helper's own debug build: `PW_ONLY=couriers1,couriers2` gives 76/76 match
(answers 70/70, DB diff 76/76, and the requests each side sent the courier fake are the same).
Not yet in a combined sweep. Local fakes only, made-up keys only, no real courier called.

- Adapters:
  - `courier_delhivery.rs`: now also serviceability (embargo check, transit days), rates and quotes,
    waybill reserve + booking, return pickup, label (PDF, link, base64), pickup request,
    credentials check. Webhooks are not ported.
  - `courier_shiprocket.rs`, `courier_rapidshyp.rs`, `courier_shipway.rs`: whole adapters except
    wallet, actual and billed charges (money work) and webhooks.
  - Fakes: `tools/courier_fakes/{delhivery,shiprocket,rapidshyp,shipway}.ts`; each file's header
    lists which input picks which answer.
- RTO task (`recordRtoForShipment`) in `courier_flows1.rs`: a scan that turns the parcel RTO, and
  Send back (courier cancel, status RTO, NDR closed, recompute and RTO task per carried order,
  timeline line). An order with sold serial units hands back (`noteRtoUnits`).
- `courier_flows2.rs`:
  - `shipments.schedulePickup`: grouped per courier and place, joining an open pickup, the courier
    asked, a refused pickup saved as failed. Hands back when the courier moved a parcel to a new
    AWB, or every parcel of a per-parcel courier is already on a pickup.
  - `shipments.createManifest`. Hands back when no parcel is found or the list is empty.
  - `inboundShipments.track`.
  - `returns.arrangePickup`: "decide later" and "the shopper sends it" are ported, with all the
    refusals. A courier collecting it hands back.
  - `orders.createShipment`: the courier choice's refusals are ported. The booking itself
    (`createShipmentForOrder`) hands back.
- `kit_writes_orders7.rs`: `orders.fulfilAll`, `orders.addTracking` and
  `shipments.updateTracking` with a courier name that is a connected app: the parcel moves under
  the app and the courier is asked at once (`trackNow`).
- Fix: cancel and send-back refusals are 412 again, as shipping.service's own `courierToRpc`
  maps them (`ShipmentNotCancellable` with `{ block }`, `ShipmentActionRefused` without data).
  Round 1 had made them 400, which was wrong. Fixture fix: couriers1 rows get `ndr_status`
  'none', not null.

# International courier quotes on the billed weight (#2575)

**Bug (live):** "Calculated by courier" rates abroad (ShipGlobal) were quoted on the sum of the
products' weights only. Order #2575 (UK, Statice Ryuko glasspad, 4.5 kg, box "All Glasspad"
64×64×8 cm = 6.554 kg volumetric) was charged ShipGlobal Premium ₹3,381 (priced at 4.5 kg)
while ShipGlobal bills 6.554 kg (₹4,040). Every bulky, light parcel abroad was undercharged.

**Fix:**
- `quoteProfileLines` (`packages/core/src/shipping/profiles-service.ts`) now works out, abroad
  and only when a courier quoter is passed, each profile part's parcel with `cartParcelFor`:
  the same box (variant box preset / custom package, the biggest when they differ, else the
  store's main box), packing weight and billed weight (max of actual + packing and L×W×H ÷ 5000)
  that booking and the India Delivery options engine already use.
- `priceCourierRates` (`courier-calculated.ts`) takes those parcels and asks the courier on
  `courierParcelFor(...)`: the billed weight, never below the products' own weight (a cart line
  with no weight makes the parcel guess 500 g), plus the box dims. No box known: actual weight,
  as before. The quote cache key now includes the box.
- `CourierQuoteQuery.dimensionsCm` (optional) is passed on to the provider as
  `RateQuery.dimensionsCm` (`courier-quoter.ts`).
- ShipGlobal's `/apiv1/rates/calculate` documents weight, country and postcode only, so the box
  is not sent; the billed weight alone fixes the price. `chargeableWeightGrams` still comes from
  its `billed_weight`.

**Shown = charged = profit:** checkout (`quoteCartShipping`), `placeOrder` (re-quotes server
side) and admin draft orders all go through `quoteProfileLines` → `priceCourierRates`, so they
ask the courier on the same billed weight (and hit the same 15-minute cache entry). The courier
cost saved on the order (`courier.courierCostPaise`) is that quote's price.

**Domestic:** not affected. Courier-calculated zone rates are never quoted in India, and the
Delivery options engine already prices Indian couriers on `cartParcelFor(...).billedGrams`
(#1546).

**Tests:** `courier-calculated.test.ts` — #2575 case (4.5 kg in 64×64×8 → 6,554 g + box), small
heavy item (actual + packing wins), no box (actual), mixed cart (biggest box; heavy multi-pad
cart where actual wins), never below product weight.

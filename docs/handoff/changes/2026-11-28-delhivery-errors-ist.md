# Delhivery: courier's words on label errors, IST scan times (28 Nov 2026)

Branch `fix/delhivery-errors-ist`, from `origin/main` 6abc7dfb4 (release #1814). Owner approved
items 32 to 34 in chat on 28 Nov ("build 32 to 34"). Not pushed, no PR.

## Starting point

`82be3836c` (#1812, live 27 Nov night) had already done part of both items. It made booking refusals
carry Delhivery's remarks and `rmk`, made the single label route answer a 409/424 HTML page instead
of a 502, gave label-collect skips the courier's words as `detail`, and read tracking `ScanDateTime`
as IST through `courierTimeToIso`. This branch closes the gaps that were still open.

## What changed

1. **`rmk` is read as a refusal reason** (`packages/shipping/src/courier-error.ts`). `REASON_KEYS`
   was missing `rmk`, so a Delhivery 4xx such as `{"success":false,"rmk":"..."}` reached staff
   as "returned HTTP 400". It now reads "The courier refused it: <rmk>".
2. **The packing slip's own words** (`packages/shipping-delhivery/src/label-pickup.ts`). When a
   packing slip answer has no PDF but does carry words (`rmk`, `error`, `message`, `detail`,
   `remarks`, or the package's `error` and `remarks`), `getLabel` now throws `rejected` with
   "Delhivery did not hand over the label for <waybill>: <words>". Before, every slip without a
   PDF read "has no label yet". An empty slip still means not ready (`label_not_ready`).
   The new helper is `packingSlipRefusal`.
3. **`label_not_ready` reaches the route** (`packages/api/src/services/shipments-provider.service.ts`).
   `courierToRpc` dropped `CourierError.detail`, so the route's 409 "not ready" branch never fired
   on live: everything came back as 424. The detail now travels as the ORPC error's `data`, as
   `bookShipment` already did.
4. **Order number instead of the waybill** (`shipmentLabelFile`, `shipping.service.ts`). Any
   courier message that names the waybill now swaps it for `#<order>`. Before, only the
   not-ready message did this.
5. **Label route** (`apps/admin/src/app/api/shipments/[id]/label/route.ts`,
   `apps/admin/src/lib/label-problem-page.ts`). The route still sends an HTML page to a browser tab
   (Accept has `text/html`). Any other caller now gets JSON `{ error: { code, message } }` with
   the same status:
   - 409 `not_ready`;
   - 424 `courier` (the courier's words);
   - 404 `not_found` (the router's sentence; before it was a bare "Not found");
   - 422 `unknown` (our own failure, logged, answered in our words; before it was a bare 404).
   No path answers with a 5xx. New copy: `failedTitle` and `unknown` in `data/label-sheet.ts`, with Hindi.
6. **Print labels toast** (`use-label-sheet.ts`). A `failed` skip now shows the courier's words
   from `detail`, for example "#2520 Delhivery: The courier refused it: ...". Before, it showed
   "did not hand it over, try again".

Scan times (#33) needed no code change: `delhiveryTracking` already reads `ScanDateTime` as IST
through the shared `courierTimeToIso`, the same helper RapidShyp uses. I added a test with a
tracking payload shaped like Delhivery's real answers. It covers both the `T…000` and the
space-separated forms, and a scan just after midnight IST, which falls on the previous UTC day.
The webhook's `StatusDateTime` is used only as a dedupe id, never as a time, so it is unchanged.

## Checks run

- vitest:
  - shipping-delhivery `delhivery.test.ts` + new `label-errors-ist.test.ts`: 68 pass;
  - shipping `courier-refusal`, `courier-time`: 10 pass;
  - admin `api/shipments/[id]/label/route.test.ts`: 7 pass;
  - admin `lib/i18n.test.ts`: 21 pass.
- tsc: shipping, shipping-delhivery, api, admin: clean.
- Biome on the changed files: clean.
- Not run: the api database tests. None of them covers `shipmentLabelFile` or `courierToRpc`.
- Note: `shipping.service.ts` was already 605 lines (over the 500 cap) before this branch. These
  edits added no lines to it.

## How to check

1. Open a Delhivery shipment whose label Delhivery has not made yet and click Print label. The tab
   should show "Label not ready" and the order number. Status 409, visible in devtools.
2. Open a Delhivery shipment that Delhivery refuses (a cancelled or foreign waybill) and click
   Print label. The page should be titled "Could not get the label" and show Delhivery's sentence.
   Status 424, not "Bad gateway".
3. Run `fetch('/api/shipments/<id>/label').then(r => r.json())` in the admin console on such a
   shipment. It should return `{ error: { code, message } }`.
4. Shipments → Booked → Print labels, including one that fails. The toast should show the courier's
   reason for that order.
5. On an order's tracking timeline, Delhivery scan times should match Delhivery One (IST).

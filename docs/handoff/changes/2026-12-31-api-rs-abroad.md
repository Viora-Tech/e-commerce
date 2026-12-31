# api-rs: customs values for parcels going abroad (31 Dec)

Branch `api-rs-abroad` (from `origin/dev`). Nothing changes on live: every parcel going abroad
still hands back to TS (`createShipment`).

## Before / after

| Piece | Before | After |
| --- | --- | --- |
| `customsValues` (what customs is told the goods sold for) | not in api-rs | ported (`apps/api-rs/src/procs/courier_abroad.rs`), 51 scenarios byte-equal with TS |
| `issuedInvoice` (invoice number on the booking) | number only, own SQL | shared `issued_invoice` (same SQL as TS, also returns snapshot + parcel) |
| Booking input lines abroad | parcel abroad handed back before any line was built | lines carry `customsPaise` (between `sku` and `unitWeightGrams`, as TS) |
| Create shipment, parcel abroad | hands back | still hands back: `books_abroad()` is false for every courier |
| ShipGlobal booking (order/add + getLabel + saved-order memory) | hands back (`Port`) | still hands back, not ported (see below) |
| DHL Express / FedEx booking | hands back | still hands back |

## Why ShipGlobal, DHL and FedEx stay on TS

All three return their label (and DHL/FedEx the commercial invoice) as `documents`. TS always
joins them with pdf-lib (`packages/core/src/shipping/label-documents.ts`,
`shipmentDocumentsAsLabel`), even a single document: it builds a new PDF, copies pages and saves
it with pdf-lib's own object streams, ids and timestamps. No Rust code can store the same bytes.
And api-rs cannot decide after the courier call: the booking phase is sealed once the courier is
asked (a hand-back then would book twice). So a ShipGlobal booking could never be proven equal,
and its port (order/add, pay, saved-order memory, the write beside the transaction) was not
written: it would be code that can never be turned on.

Ways to unblock, for the owner to pick:
1. TS stores a single `documents` PDF as the courier sent it (no pdf-lib when there is one
   document). Then ShipGlobal can be ported and proven; DHL/FedEx (two documents) stay on TS.
2. Accept that api-rs stores the courier's own PDF(s) unjoined for these couriers (not byte-equal).

## Proof

`apps/api-rs/tools/courier_abroad_db/gen_customs.ts` runs TS `issuedInvoice` + `customsValues`
on a scratch copy of the database (order #59, rolled-back transaction per scenario) and writes
`customs.json`: rupee orders, before/after 22 Dec 00:00 IST (customer currency start, including
the exact instant), pounds/yen/dinars, stored and missing amounts in the foreign currency,
delivery and discount shown, one and two parcels, part-booked parcels, foreign and rupee payments,
refunds, issued invoices (rupee and foreign snapshot). `customs_on_a_scratch_database`
(ignored; needs `API_RS_BOOK_TEST_DB`, `--test-threads=1`) replays them: 51 of 51 equal.

## Found on the way

The first Rust copy had the customer-currency start one week late (29 Dec); the scenarios caught
it (13 differed). TS: `CUSTOMER_CURRENCY_FROM = 2026-12-22T00:00+05:30`.

## Hands back (before any courier call)

A null line in the issued invoice snapshot; on an invoice in another currency, a total that is
text, a list or an object (JS `Number()` not copied).

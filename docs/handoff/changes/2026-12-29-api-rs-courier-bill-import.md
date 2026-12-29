# api-rs: courier bill import in Rust (29 Dec 2026)

`shipments.importCourierBill` now runs in api-rs (`apps/api-rs/src/procs/courier_bill.rs`,
registered in `procs/mod.rs`). Same permission (`orders.write`), input checks, errors and answer as
`routers/shipments-charges.ts` → core `courier-bill/import.ts` → `applyBilledCharges`.

## What is ported

- Input: `provider` (trimmed, 1–60), `fileName` (trimmed, ≤ 200), `dataBase64` (1 to 10,666,668
  characters), read like `Buffer.from(.., 'base64')`; over 8 MB is TS's BAD_REQUEST.
- Tables: an .xlsx (zip) is read with the `calamine` crate (new dependency, owner OK 29 Dec), the
  unzipped size capped at 40 MB like xlsx.ts; anything else is CSV text (`TextDecoder` + the
  existing `kit_writes_apps7::parse_csv`, a port of core `parseCsv`).
- Readers: Delhivery's wallet export (`delhiveryWalletBills`: IST dates with V8's day roll-over,
  ₹ and commas, debit/credit, Protect rows, claim payouts left out, refund-first windows, rows
  repeated across sheets counted once by Txn ID) and the simple AWB / Amount / Charged weight
  sheet (`simpleBills`: the same loose column names, `Rs.` / `INR` stripped, kg or grams, later
  row wins). Unknown files: the same BAD_REQUEST messages.
- Write: this store's shipments with `provider` by AWB (500 per lookup), `booked_*` kept once,
  charge history merged by ref, sorted with `localeCompare`, last 40 kept, `billed_source =
  'import'`, nothing written when nothing changed. Answer `{ matched, updated, unmatched (20),
  format, parcels, unmatchedCount }`; the change is logged like TS.

## Hands back to TS (before any write)

- A simple bill whose date cell is not ISO text (`02/12/2026`, `2 Dec 2026`, a date-styled
  serial number): TS's `new Date(text)` runs V8's own guesser.
- An ISO date-time with milliseconds and no offset (`2026-12-02T10:00:00.5`; without milliseconds it is read as IST like TS): TS reads it in the server's time zone.

## Known differences (outside real exports)

- calamine starts a sheet at its first row with a value; TS's reader at the first `<row>`
  element, so a styled but empty first row makes TS miss the header and Rust find it.
- A broken zip says "invalid zip data" (fflate's usual words); a zip with no workbook says
  "No sheets found in the spreadsheet.". Other fflate messages are not copied.

## Checks

- `apps/api-rs/tools/courier_bill_gen.ts` (run in wt-spa: `cd packages/core && bun --no-env-file
  ../../apps/api-rs/tools/courier_bill_gen.ts`) builds 20 small .xlsx / .csv files shaped like
  Delhivery's wallet export and RapidShyp / Xpressbees / Shadowfax / Ekart bill sheets (made-up
  AWBs and amounts) and records what the TS readers return in
  `apps/api-rs/src/procs/courier_bill_cases.json`; `cargo test courier_bill` compares every case.
- Unit tests: input checks, base64, refusals, column detection, the write plan (first bill,
  re-apply changes nothing, later bill keeps booked), history merge and cap, answer shape.
- No DB test: api-rs has no test database; the SQL is two plain statements on `shipment`.

## Build

- `calamine = { version = "0.41", default-features = false }`: pure Rust (quick-xml, zip 9 which
  api-rs already uses, encoding_rs). No Dockerfile or build setting change.

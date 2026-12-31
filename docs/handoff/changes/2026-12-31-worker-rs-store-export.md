# Rust worker: store export ported (31 Dec)

Branch `worker-rs-store-export` (from `origin/dev`). Nothing switched on: the job only moves to
Rust when `store-export` is added to `RUST_WORKER_JOBS` on both workers.

## What changed

- **Store export now in Rust** (`apps/worker-rs/src/jobs/store_export/`). The "Your store's data"
  export (Settings → General) is a full copy of the TS job (`runStoreExport` and
  `buildStoreExport` in `packages/core/src/store-data/`):
  - the export row goes queued or failed → running → ready (file key, size, table and row
    counts, finished, expires in 7 days); a failure writes the reason on the row and the job
    retries;
  - every table with a `store_id` column becomes `tables/<name>.ndjson`, then `README.txt`,
    `manifest.json` and `store.json`, in one zip;
  - secrets are hidden the same way: encrypted values show `[encrypted]`, token / secret /
    password / passcode / hash keys show `[redacted]`, customer phones are decrypted;
  - old exports past their 7 days have their files deleted.
- Rows are written exactly as JS writes them (`js_json.rs`): `1.50` becomes `1.5`, keys like
  `"2"` and `"10"` come first, the same escapes.
- **One new crate, approved by the owner:** `zip` 9.9.0 (28 Nov 2026, MIT), deflate only
  (`deflate-flate2-zlib-rs`, no zopfli). Its deflate pulls flate2 1.1.11 and zlib-rs. Named in
  `THIRD_PARTY_NOTICES.md`.
- The zip is saved through the TS render step (new ops `storagePut` / `storageDelete`,
  `apps/worker-rs/render/storage.ts`), so the store's storage (local folder, R2, S3, an app's
  storage) is the same TS code. Rust writes the zip to a temp file and the render step reads it.
- `apps/worker/src/store-export.ts`: the TS Worker starts paused when `RUST_WORKER_JOBS` names
  `store-export` (as for back-in-stock).
- `apps/worker-rs/docs/jobs.md` row updated.

To turn it on: add `store-export` to `RUST_WORKER_JOBS` on both workers. The worker-rs image
needs the render step (bun), like the other jobs that use it.

## Proof

Parity on a copy of the local `commerce` database (2 stores, 248 store tables) plus test rows
(customers with encrypted phones, odd JSON numbers and keys, expired exports). TS and Rust ran
the same 6 jobs: 3 built exports, one already ready, one of another store, one where storage
fails. Same results, same export rows (status, key apart from its random part, counts, error,
7-day expiry), every other table the same, same files kept and deleted, and all 753 files inside
the 3 zips byte for byte the same (only `exportedAt` differs, the clock). The zip itself is a bit
smaller than fflate's, so `size_bytes` differs. `cargo test`: 110 passed.

## Not checked

- A real bucket (R2 / S3): only the local folder, through the same TS code.
- A very big store: the zip is built in memory, as in TS.
- Row order inside a table file: neither side sorts (the TS query has no `order by`); both read
  in the database's own order and matched in the run.
- TS works out the storage before marking "running"; Rust only at save time. A store whose
  storage cannot be worked out is marked failed in Rust, while TS fails the job without a mark.
- An error message cut in the middle of an emoji at 500 characters: Rust stops before it.

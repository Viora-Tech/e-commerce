# api-rs: storage checks and purchase document upload in Rust (30 Dec 2026)

Three admin actions that always went to TS now run in api-rs. Two others stay on TS on purpose
(see the end).

## What moved

| Procedure | TS source | Rust |
| --- | --- | --- |
| `store.verifyStorage` | `verifyStorageCredentials` → `verifyWithUploads` | `procs/storage_verify.rs` |
| `store.testStorageConnection` | `testStorageConnection` (media.service.ts) | `procs/storage_verify.rs` |
| `purchaseDocuments.upload` | `uploadPurchaseDocument` (core inventory/documents.ts) | `procs/purchase_upload.rs` |

### Storage checks

- Same order and words as TS:
  - `verifyStorage`: each enabled provider's config errors (`r2: bucket is required`) joined by `; `.
    The registry is `storageRegistryFor` (every provider on the platform bucket, else the installed ones).
  - `testStorageConnection`: "This storage connection is not available.", the masked-secret
    refusal, the factory errors, then the check. The `storage-test-connection` limit (5 in 5
    minutes) is counted after everything that could hand back.
- The checks copy the real providers:
  - S3: PUT `.waimers-connection-test`, HEAD, DELETE (its failure ignored), `describeS3Error`.
  - R2: HEAD the bucket.
  - Local folder: "Files are written to <dir> on this machine."
  - Then the browser upload (CORS) preflight, with the same CORS rule text.
- AWS SDK behaviour copied (client-s3 3.1140):
  - The error name is the XML `<Code>`, else `NotFound` for a 404, else `Unknown`.
  - The message is the XML `<Message>`, else `UnknownError`. So a HEAD 403 reads
    "Could not reach S3: UnknownError", exactly like TS today.
  - 3 tries for 500/502/503/504 and throttling codes. No redirects followed.
- `storage.rs` got: `config_errors` / `create_checked` (the factories' exact messages),
  `Bucket::new_at` (the override address passed in, for tests), `send_raw` (a signed request
  through a given client). `kit_writes_store2::merge_masked` is now `pub(super)`.

### Purchase document upload

- oRPC sends a call with a `File` as multipart form data (`data` = `{json, meta, maps}`, the file
  as field `0`).
  - api-rs has a route just for `/api/rpc/purchaseDocuments/upload`, with a 17 MiB body limit
    (other routes keep 4 MiB).
  - `rpc::multipart_input` puts the file into the input where oRPC would (`$apiRsFile`: name,
    type, size, bytes).
  - A meta, a missing file or a field that is not a file hands back.
- Then the same steps as TS:
  - The Zod checks hand back.
  - `DOC_TYPE`, then `PO_NOT_FOUND` / `SHIPMENT_NOT_FOUND`.
  - The row (`pending`), with the file name cleaned like `cleanName`.
  - The PUT to `stores/<store>/private/purchase-documents/<id>.<ext>`. A failed PUT is a 500 and
    the row rolls back.
  - The answer is `{ id, status }`.
  - The activity row logs the file as `{ file: name }`, like `scrubAudit`.
- Hands back: the local upload folder (row rolled back first), and a name whose 120-unit cut
  would split an emoji.
- Admin hook (`apps/admin/src/lib/api-rs/forward.ts`, `sendForm`):
  - A listed call whose body is form data goes to api-rs on its own, as the same form.
  - Fallback: TS runs with the same file.
  - Once it may have reached Rust (network error, timeout), the caller gets the 503 "unsure"
    answer and TS does not run it again.

## Checks run

- `tools/storage_verify_gen.ts` runs the real TS `S3StorageProvider` / `R2StorageProvider`
  against a local fake bucket with 26 scripted answers. It records the requests and TS's
  `{ ok, message }` in `src/procs/storage_verify_cases.json`.
  - Run it with `TS_ROOT=<checkout with node_modules> bun --no-env-file apps/api-rs/tools/storage_verify_gen.ts`.
  - It builds its own client pointed at 127.0.0.1, and fails if the fake saw no request.
- `cargo test storage_verify purchase_upload multipart_input`: 8 tests pass, including all 26
  TS cases (same messages and the same request order).
- Admin `src/lib/api-rs/forward.test.ts`: 13 pass (3 new for form data).
  - Run with main's vitest and a scratch alias config, because this worktree has no node_modules.
  - `@commerce/api` was stubbed for `isReadPath`.
- Not run: no DB test of the upload insert (api-rs has no test database), no parity run against
  a live api-rs.

## Known differences

- If the bucket cannot be reached at all (DNS, refused, TLS, timeout), the text after
  "Could not reach S3:" is reqwest's error, not Node's.
- The upload's PUT is not retried. The SDK would retry a 5xx up to 3 times.
- A storage provider id api-rs does not know (anything but local, r2, s3) hands back.
- A saved storage secret that only opens with `SETTINGS_SECRET_PREVIOUS`: TS's two storage
  checks decrypt with the current key only and throw (500); api-rs opens it with the keyring.

## Still on TS (not ported)

- `marketing.emailTemplates.starters`: every starter is MJML compiled with this store's logo,
  colour and newest products. MJML is held on purpose (owner's decision). `mrml` matched 0 of 20
  starters earlier.
  - The output depends on store data, so it cannot be made ahead of time.
  - Making it with placeholders and swapping values in later would not be byte-equal (MJML changes
    colours, widths and escaping, and the product count changes the layout).
- `themes.import.head` / `.render` / `.shopify`: the full Shopify Liquid render (core
  `theme-import/`, about 17,000 lines with tests) and the zip import. The Liquid theme import is
  also held on purpose. This is a project of its own, not a leftover.

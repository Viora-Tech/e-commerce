# worker-rs: the AI queues move behind switches (31 Dec)

Branch `feat/worker-rs-queues` (from `origin/dev`, not from `feat/worker-rs-render-in-image`). Nothing
is turned on: a queue moves only when its name is in `RUST_WORKER_JOBS` on both workers.

## Which queues were still TS-only

apps/worker makes 25 BullMQ Workers; worker-rs could take over 16 before this. The 9 left:

| queue | name | now |
|---|---|---|
| `{ai}-bulk-write` | `ai-bulk-write` | Rust queue, body in TS (this change) |
| `{inbox}-ai-reply` | `inbox-ai-reply` | Rust queue, body in TS (this change) |
| `{ai}-purchase-documents` | `purchase-documents` | Rust queue, body in TS (this change) |
| `{media}-process` | - | stays TS: sharp; see below |
| `{media}-video` | - | stays TS: ffmpeg, not in the worker-rs image |
| `{themes}-screenshot` | - | stays TS: Chromium, not in the worker-rs image |
| `{apps}-events` | - | stays TS: the plugin host, every app's own outside calls |
| `{apps}-jobs` | - | stays TS: the plugin host (imports, social publish, ...) |
| `{domains}-route` | - | stays TS: Dokploy / Cloudflare for SaaS, no fake to prove against |

The `review-summaries` sweep is also still TS (AI, skipped earlier on the owner's word); not touched.

## What changed

- `apps/worker-rs/src/jobs/queue_workers/ai.rs` (new): the three AI queues, wired in
  `queue_workers/mod.rs` (`NAMES`, `run_job`, `workers()`): fair per store with `QUEUE_LIMITS`
  (`aiBulkWrite` 2/1, `inboxAi` 6/2, `purchaseDocuments` 2/1), the 120 s / 180 s locks TS asks for.
  The job bodies run in the TS render step (`runAiJob`, `runInboxAiReply`, `readPurchaseDocument`):
  every model call goes through the Vercel AI SDK, whose request bodies are built from zod schemas
  and change with SDK releases, so a Rust copy could not stay byte-equal. For Inbox, Rust publishes
  the realtime events the run returns; the render step hands over the exact `JSON.stringify(event)`
  strings, so the channel bytes are TS's.
- `apps/worker-rs/render/render.ts`: ops `aiBulkWrite`, `purchaseDocument`, `inboxAiReply`; and
  `LOCAL_UPLOAD_ROOT` defaults to apps/admin as in apps/worker/src/index.ts (documents and writer
  photos on local storage are read from there). This also makes the store export's `storagePut`
  write where the TS worker writes on a machine with local storage.
- `apps/worker/src/ai-bulk-write.ts`, `inbox-ai-reply.ts`, `purchase-documents.ts`: `autorun:
  !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('<name>')`, as the other moved queues.
- `apps/worker-rs/tools/parity/run.py` + `ts-run.ts`: cases `queue:ai-bulk-write`,
  `queue:inbox-ai-reply`, `queue:purchase-documents` with their own fixtures (`ai_fixtures`), run
  with `AI_PROVIDER=mock` on both sides and every gateway key removed from the env; the fake server
  must see no request.
- `apps/worker-rs/docs/jobs.md`: the rows above, with the reasons for the ones that stay.

## Why media-process stays on TS

The worker-rs image of `feat/worker-rs-render-in-image` carries sharp, so `{media}-process` could be
handed to the render step like the AI queues. Not done: one render child serves every op (messages,
money steps); full-size AVIF/WebP encodes there would put sharp's memory peaks and any native crash
next to them, while apps/worker guards media with `MEDIA_CPUS` concurrency, size limits and its memory
guard. It saves no memory either (the memory is libvips's, in whichever process runs it).

## Checked

`python apps/worker-rs/tools/parity/run.py <worker-rs.exe> <case>` (throwaway databases, dropped at
the end; worktree sources, node_modules of the main checkout through a Bun preload), 1 Jan:

- `SAME queue:ai-bulk-write`: 6 jobs (copy + SEO + tags with a gone product, keywords only,
  cancelled, a cart suggestions run, bulk writer off, unknown run); ai_job, ai_job_item,
  cart_suggestion, ai_usage the same; 0 requests on both sides.
- `SAME queue:inbox-ai-reply`: 11 jobs: answered x3 (one a repeat), handed off x2 (a person, a
  refund), skipped x6 (staff replied, WhatsApp, superseded, missing chat, mode off, not
  installed); inbox_message, inbox_conversation, inbox_ai_event, ai_usage the same; 0 requests.
- `SAME queue:purchase-documents`: 7 jobs (2 read, broken PDF unreadable, missing file, already
  read, reader off, unknown); purchase_document and ai_usage the same; 0 requests.
- Still the same after the render.ts change: `queue:notifications`, `queue:inbox-whatsapp-send`,
  `queue:channel-sync`, `queue-limits`.
- `cargo build` clean (only the 8 warnings dev already had). `cargo test` not run.

## Left

- Switching any of the three on needs `RUST_WORKER_JOBS` on both workers and a worker-rs that can
  start its render step (bun + the repo, or the image of `feat/worker-rs-render-in-image`).
- The render step needs the TS worker's full env for `purchase-documents`: the document's storage
  reads `SETTINGS_SECRET` through `loadEnv`, which refuses to run without `DATABASE_URL_OWNER` and
  `REDIS_URL` (found by the parity case: without them every read ends `file_missing`). Give
  worker-rs the same env as apps/worker before switching it on. The AI keys (`AI_GATEWAY_API_KEY`
  / `OPENROUTER_API_KEY`, `AI_*`) must be there too, or every run ends "AI is off".
- The Inbox events published from Rust are not compared by the harness (their message ids are made
  per run); the code path is the one `inbox-whatsapp-send` already uses.
- Not run: `bun run typecheck` for apps/worker and the render step (the worktree has no
  node_modules; no `bun install` by rule).

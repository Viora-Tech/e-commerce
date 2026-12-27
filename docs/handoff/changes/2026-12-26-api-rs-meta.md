# 26 Dec: Meta procedures in api-rs (unswept)

Branch `rust-move`. Rust code in `apps/api-rs/src/procs/meta_*.rs`; it compiles (`cargo check --tests`)
but the parity sweep has **not** been run. Every branch that is unsure hands back to TS.

## Ported (35 procedures)

- **Pixels** (`meta_pixels.rs`, Graph calls in `meta_graph.rs`): `pixels.create`, `update`, `setToken`,
  `clearToken`, `setStatus`, `remove`, `sendTest`. Token check = read, then one test event for a #100.
- **Meta ads results** (`meta_ads.rs`): `metaAds.state`, `connect`, `pickAccount` (hands back with no
  queue or no matching choice), `syncNow`, `disconnect`. `report` and `campaign` stay on TS (the
  figures code is large).
- **Sales channels** (`meta_channels.rs`): `salesChannels.saveControls`, `connect` (request /
  join an existing platform / Meta or Google sign-in with PKCE; WhatsApp re-link hands back),
  `cancel`, `syncNow`, `pause`, `disconnect`, `saveOpenAiFeed`. On TS: `social`, `agentic`,
  `knowledge*`, `testQuery`.
- **Social posting** (`meta_social.rs`): `social.connectInfo`, `accounts`, `disconnect`,
  `updatePost`, `posts`, `addXAssisted`, `markPosted`, `retryTarget`, `cancelPost`, `approvePost`,
  `saveSettings`, `saveXKeys`, `removeXKeys`, `automations`, `deleteAutomation`, `post`. On TS:
  `connect` (code swap with Meta), `createPost` / `postNow` (image job, links), `captionPreview`
  (AI), `saveAutomation` (refine), `settings` (live theme logo).

## Outside calls

- Rust reads `META_GRAPH_BASE_URL` (default `https://graph.facebook.com`). TS: same env in
  `packages/core/src/pixels/meta.ts` (`META_GRAPH`, one line).
- Fake: `apps/api-rs/tools/fake_meta.ts` (tokens `meta-good`, `meta-sendonly`, `meta-expired`,
  `meta-boom`), wired in `fake_outside.ts`; the recorded body masks `event_id` / `event_time`.

## Sweep (`PW_ONLY=outside-meta`)

`parity_writes.ts`: env (fake base URL, made-up `META_APP_ID` / `META_APP_SECRET` / `META_ADS_READ=on` /
`META_SOCIAL_CONFIG_ID`), a `channelSync` queue in `queuesOn`, a mask for sign-in links (checks the
state's mac, hides `code_challenge`) and the `outside-meta` section. Things to watch on the first run:

- `pixel_event_log.event_id` of a test send (origin `test`) is masked in `mask()`, unless a case seeded that id.
- The fixture inserts in the social part are written blind (column names from the schema): fix them
  if they fail.
- Setting `META_APP_ID` for the whole run changes `salesChannels.controls` / `readiness` answers on
  both sides (same on both, so it should still match).

## Wave 2 (unswept)

Ported:

- `metaAds.report`, `metaAds.campaign` (`meta_ads_report.rs`). The range refines (`from <= to`,
  at most 400 days) are checked by hand and hand back, as TS answers them with a zod 400.
- `salesChannels.social`, `agentic`, `knowledge`, `knowledgeSave`, `knowledgePublish` (`meta_agentic.rs`).
- `social.settings` (live theme logo via `kit_batch6::live_theme_settings`, same rules as `storeLogo`),
  `saveAutomation` (refines checked by hand: window order, collection needed, caption style an object),
  `createPost` / `postNow` (queues `social:prepareImage` on `{apps}-jobs` after commit; hands back
  with no BullMQ or a handle `encodeURIComponent` would change), and `connect` (`meta_social.rs`).
- `social.connect`: every hand-back runs before the code swap. After it, Rust answers everything:
  TS's words (`Could not reach Meta`, Meta's message cut to 300, `Meta did not return access...`,
  `Meta answered <status>`, `no_pages`), and a 500 where TS would throw on an odd shape. TS's
  social `GRAPH_BASE` now also reads `META_GRAPH_BASE_URL` (`packages/plugin-social/src/graph.ts`).

Left on TS:

- `salesChannels.testQuery`: needs the channel catalog and product suggestions (`catalog.ts`,
  `suggestProducts`), not in Rust yet.

Sweep: the `outside-meta` section now also covers the new procedures. The `{apps}-jobs` queue is
made when `outside-meta` is named. `fake_meta.ts` answers the social connect code swap, `me` and
`me/accounts` (codes `code-social-good` / `none` / `down`). `fake_outside.ts` passes the query.
Token checks in the fake now use the prefix, so the sweep's long made-up tokens match.

## Wave 3 (unswept): the two AI calls

The no-hand-back rule covers Meta and payment gateways only. AI calls hand back on model failure
the way `kit_writes_ai1.rs` does: `undo_hit` first, so the burst-limit hit is counted once.

- `salesChannels.knowledgeScan` (`meta_agentic.rs`):
  - Ported pieces: `loadKnowledgeSources`, `richTextToText` (Lexical and plain text), the instructions and
    content, and `StoreKnowledgeSchema` (written by hand as zod 4's JSON schema).
    `tools/ai_capture.ts` now captures `storeKnowledge`, and a captured copy wins once
    `ai_capture.json` is regenerated.
  - The call uses `maxOutputTokens` 4000 through the new `ai_client::generate_structured_max`.
  - The answer goes through the schema, then `mergeDraft`, then the overview.
  - Hands back for an HTML About or policy body, two About pages, a text cut inside an emoji, a model
    failure, or an answer the schema refuses.
- `social.captionPreview` (`meta_social.rs`):
  - Routed like a detached call: `write: false`, because canDetached is never queued for approval.
    The activity row is still written.
  - The template path is answered in Rust: either a `template` style, or an `ai` style that the
    allowance check refuses (`feature_off`, `quota`, through the new
    `ai_client::admission_refusal`, which counts nothing).
  - When TS would admit the AI call, Rust hands back before anything is counted. The caption
    writer (first photo from storage, caption guard) is not ported.
  - Also hands back for a product in several collections (TS takes whichever row comes first).
- Sweep: `outside-meta` now starts the fake model too. `fake_ai.ts` answers the knowledge scan
  (`faq` in the schema). New cases: knowledgeScan, two template previews, an AI-style fallback,
  a missing product, and no networks.

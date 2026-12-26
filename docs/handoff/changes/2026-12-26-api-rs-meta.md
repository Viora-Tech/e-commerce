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

- `pixel_event_log.event_id` of a test send is a random UUID on each side: mask it in `dbDiff` if it
  shows up.
- The fixture inserts in the social part are written blind (column names from the schema): fix them
  if they fail.
- Setting `META_APP_ID` for the whole run changes `salesChannels.controls` / `readiness` answers on
  both sides (same on both, so it should still match).

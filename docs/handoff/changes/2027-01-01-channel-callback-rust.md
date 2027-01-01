# api-rs answers the sales channel / Meta ads connect callback (group `channels`)

Branch `feat/api-rs-finish`. Off until `channels` is in `API_RS_ROUTES`.

- `src/next_routes/channels.rs` answers `GET /api/channels/{provider}/callback` for every
  outcome before the partner call: bad or expired state, wrong provider, cancelled, signed out
  (`/login`), not a member of the store. Same redirects as TS.
- With a code and a member it hands back: TS exchanges the code with Meta/Google, finds or makes
  the catalog, links WhatsApp and queues the first sync (`completeChannelConnect`,
  `completeMetaAdsConnect`). None of those clients or jobs are in Rust, and the partner's
  refusal text goes into the redirect.
- `tools/channels_parity.ts`: 26 cases, 0 different (partner step only checked to hand back).

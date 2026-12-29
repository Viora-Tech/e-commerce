# api-rs leftovers 9 (29 Dec)

Seven more admin procedures answer from the Rust API (`apps/api-rs/src/procs/leftovers9*.rs`):

- `cartUpsell.estimateSuggestions`, `cartUpsell.pickSuggestions`: the cost estimate and the start
  of an AI picking run, on the shared `commerce-rules` crate like worker-rs. The run job goes on
  `{ai}-bulk-write` (`run`) after the request commits. `leftovers9_cart_text.rs` and
  `leftovers9_cart_prompt.json` are copies of worker-rs `cart_suggestions/text.rs` and
  `prompt.json`: change them together.
- `customerPrivacy.export`: the JSON or CSV file, same as TS, and the `export.downloaded` audit row.
- `seo.agentReadiness`: the AI agent readiness check with its probes of the shop's own site
  (tests use a local fake site only).
- `store.updatePayments`: masked keys kept, keys of the other mode kept waiting, each gateway's
  settings checked, keys encrypted with the current key (the shared `prepare_providers`).
- `themes.checkNeeds`: what a theme points at that the shop lacks. `leftovers9_catalogue.json`
  is the app id/name list from `catalogue.generated.ts`: refresh it when apps are added.
- `purchaseDocuments.read`: queues the `read` job on `{ai}-purchase-documents`.

Build: api-rs now depends on `crates/commerce-rules`, so its Dockerfile copies `crates/` and builds
from `apps/api-rs` (same layout as worker-rs).

Still handed to TS: no Redis, no SETTINGS_SECRET, input Zod refuses, a payment gateway whose checks
are not ported, a theme with connected settings or loops. A queue add that fails after commit is
only logged (TS cancels the run or answers 500), the same as `ai.bulkWrite`.

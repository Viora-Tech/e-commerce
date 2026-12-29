# api-rs: wave B leftovers (AI writers, bulk runs, previews, reads)

Branch `rs-b`. Two new modules in `apps/api-rs/src/procs/`, unswept.

## leftovers7.rs

Ported:
- `ai.writeProduct`: the product writer prompt, schema and `clampProductCopy`.
- `ai.suggestKeywords`: the Search Console queries for the product page, the prompt and `clampKeywords`.
- `themes.proposeSection`: the section writer prompt, schema, `clampSectionProposal` and `proposalProps`.
- `ai.bulkWrite`: `checkAiAvailable`, the bulk writer switch, `createAiJob`, the `{ai}-bulk-write` job (added after commit) and the run view.
- `ai.cancelBulk`.
- `media.videoLink`: YouTube and Vimeo oEmbed.
- `redirects.brokenLinks`: the list plus `suggestRedirect`.
- `products.previewImport`: the CSV parse with its issues, ignored columns, summary and sample.
- `media.posterFor` and `themes.lastSaved`: both were already ported. They are routed now because TS lists them as reads.

Hands back to TS when:
- the product writer gets photos (`mediaIds`);
- a keyword request has a category (the taxonomy file);
- store text would be cut inside an emoji;
- the model fails, or its output fails the schema. The burst-limit hit is taken back and TS runs the call again;
- `bulkWrite` has no BullMQ Redis;
- the oEmbed answer redirects or is too large;
- the input is something zod would refuse.

Not routed:
- `ai.applyBulk`: the description, keyword and stored-suggestion helpers are not in Rust.
- `cartUpsell.getSuggestions`, `estimateSuggestions`, `pickSuggestions`: the drawer config parse and the AI token estimate.
- `seo.agentReadiness`: the grading and the live-site probes.
- `themes.checkNeeds`: needs Liquid schemas.
- `themes.import.head` and `themes.import.render`: need the Liquid engine.
- `themes.import.shopify`: a File upload.

## message_previews.rs

api-rs has no React email renderer for real data. Only the sample fill-in in `email_preview.rs` exists. So these procedures answer only the cases that need no render:
- `devEmails.list`
- `devEmails.render`: the "not found" cases
- `notifications.emailSuppressions`: now routed, since TS lists it as a read
- `notifications.sendTest`: the input check and the "no email address" error, before the rate limit counts
- `orders.previewMessage`: "Order not found"
- `orders.previewRecovery`: "Checkout not found"

Not routed:
- `notifications.previewDesign`
- `marketing.campaigns.testSend`
- `marketing.emailTemplates.starters` (MJML)
- `orders.sendRecovery` (renders and sends inline)

Known difference: `devEmails.*` goes through the store scope in Rust. A signed-in user with no store gets "Pick a store first".

## Other files changed

- `ai_client.rs`: `burst` and `feature_on` are now `pub(super)`.
- `kit_writes_k.rs`: `parse_csv` is now `pub(super)`.
- `mod.rs`: the two modules are registered.

## Checks

`cargo check --tests` and `cargo test leftovers7` / `cargo test message_previews`. Unit tests only, all with fakes. There is no parity sweep yet.

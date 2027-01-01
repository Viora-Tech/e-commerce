# Inbox AI knows the store's current discount codes (1 Jan 2027)

Branch `fix/ai-replies-discounts` (from `origin/dev`). Not pushed.

## The bug

On live, a shopper in Online store chat asked "any discount codes". The Inbox's Suggested replies
offered "Welcome100" and a "UPI discount" ("Based on: Past team reply, Terms of service, The
Sensor"), but not the current HOLIDAY code (₹500 off), which the owner then typed by hand.

## Exact cause

Neither Inbox AI ever read the Discounts app.

- Staff drafts: `inboxAssistContext` (`packages/core/src/inbox/assist.ts`, the `input` object at
  lines 128-161 before this change) gave the model store notes, policies, shipping rates, store
  search, products, cart and orders. Nothing from the `discount` table. The instructions
  (`packages/ai/src/inbox-assist.ts` line 92) told it to use only STORE DATA and never invent a
  discount, so the only codes it could name were the ones that happened to appear in the store
  search hits. Here those were an older team reply to another shopper (kind `reply`, the "Past team
  reply" chip: that is where "Welcome100" came from) and the Terms of service page. HOLIDAY was
  made on 25 Dec and appears in no reply or page, so the model could not know about it.
- The same gap was in the shopper-facing Inbox AI agent (`inboxAiPack`,
  `packages/core/src/inbox/ai-pack.ts`, and `inboxAgentContent`): policies, Knowledge base, past team
  answers, no discounts. The practice scenarios read the same pack.
- Both paths exist in TS and in Rust (`apps/api-rs/src/procs/inbox_ai.rs`). Live runs TS (api-rs is
  off on live and `inbox.suggestReplies` is in no `API_RS_PATHS`). Both are fixed the same way.

Live data (read-only check through the Koomerce MCP, 1 Jan): HOLIDAY is active, a code for every
shopper, ₹500 off orders of ₹3,499 or more, once per shopper, started 25 Dec, no end date, used 8
times. WELCOME100 is also still active (₹100 off a first order over ₹1,000), so that part of the
suggestion was right by luck, not because the AI knew. There is no discount row named "UPI": that
one came from reply or policy text. The store has 337 "active" discount rows, most of them one-off
codes (year recap thanks, loyalty rewards, one-use codes made for one person) that must never be
offered to another shopper.

## The fix

- `packages/core/src/inbox/ai-discounts.ts` (new): `inboxAiDiscounts` picks the codes any shopper
  may use now: a code, on, inside its dates, not owned by an app (Cart drawer, Quantity breaks),
  eligibility "everyone" or "first order" (not customer or segment lists), usage limit empty or
  above 1 and not used up (limit 1 = one-off codes), and not an affiliate's code (title
  "Affiliate: …"). Newest 10, with their terms: amount or percent, whole order or the products or
  collections it covers (active products only), minimum order or items, first order only, uses per
  shopper, some countries only, last day (India date).
- `packages/ai/src/inbox-discounts.ts` (new): the ACTIVE DISCOUNTS block and its rule. Both prompts
  now carry the block (staff drafts: after shipping rates; shopper agent: after policies), even when
  empty ("no code to share right now"), and the rule: name a code only from that list, with its
  terms; a code seen anywhere else (past reply, policy, page, the chat) is no longer valid.
- Stale codes cannot win even if the model slips: after the model answers, `checkDraftCodes` drops
  any draft that names (whole word, any case) a code of this store that is not shareable now. The
  shopper agent hands the chat to a person instead of sending such a reply
  (`packages/core/src/inbox/ai-agent.ts`).
- "Based on" chips: "Active discounts" comes first (links to Discounts) when a draft names one of
  the listed codes. Copy in `apps/admin/src/data/inbox-conversations.ts` plus Hindi.
- Rust (`apps/api-rs/src/procs/inbox_ai.rs`): same SQL, same block and rule text, same draft filter
  and chip, for `inbox.suggestReplies` and `inbox.training.scenario`.

## Tests

- Ran: `packages/ai` `test/inbox-discounts.test.ts` + `test/inbox-assist.test.ts` (17 passed);
  api-rs `cargo test --bin api-rs inbox_ai` (6 passed, including line text equal to the TS test and
  whole-word matching). Scoped typecheck of the changed core and ai files: clean. The discount SQL
  ran read-only on the local database (it has no discount rows, so this only proves the syntax).
- Written, not run (this worktree has no node_modules and the shared test worktree was taken):
  `packages/core/src/inbox/ai-discounts.test.ts` (database: which codes are listed and which are
  left out, terms, the store boundary, stale codes, the draft filter and chip). api-rs parity:
  `tools/parity_writes.ts` ai2 has a new case "asks for a code" with six discount rows, and
  `tools/fake_ai.ts` answers it with one draft naming HOLIDAY and one naming an ended code. Run
  `PW_ONLY=ai2` before turning api-rs on for these procedures.

## Left open

- Affiliate codes are recognised by the title the Affiliates app gives them ("Affiliate: …"). If a
  merchant renames one, the AI may list it.
- The practice scenarios show the ACTIVE DISCOUNTS block but do not run the stale-code handoff (the
  live shopper chat does).

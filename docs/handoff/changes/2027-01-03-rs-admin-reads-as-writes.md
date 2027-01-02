# api-rs: the 20 catalogue writes it filed as reads are writes now

Follows `2027-01-03-admin-partial-passbacks.md` (branch `agent-passbacks`), which listed 5
`/api/v1` writes and 20 MCP writes that `procs::spec` had as `write: false`, so both routes
handed them back ("api-rs has it as a read (TS logs it as a change)").

**What TS does.** Two separate things decide how TS treats a call:

- *Approval and grants* follow the action catalogue (`kindByName` / `isReadPath`): none of the
  20 has a read name, so all are writes. `waitsForApproval` holds a write when the role ticks its
  permission (only non-`.read` permissions can be ticked, `canNeedApproval`); `canDetached`
  procedures are never held. An access token needs write access to the area.
- *The activity log* (`isRecordedChange`) skips reads, `NOT_A_CHANGE` and names starting with
  `test`. So of the 20, TS writes a `store_activity` row for 5 and none for 15.

**What changed** (`apps/api-rs/src/procs/`):

- All 20 specs are `write: true`, with the same permission. `social.captionPreview` and
  `inbox.aiAvailable` are `canDetached` on TS, so they use the detached form
  (`required: None, any: [p]`, like `leftovers7::detached`): main.rs never sends them to
  Approvals. `orders.editPreview` needs `orders.write`: a role that ticks it now hands back from
  `/api/rpc` (TS queues the preview in Approvals) where api-rs used to run it.
- The 5 TS records (`marketing.automations.mode`, `markets.suggestions`,
  `social.captionPreview`, `themes.webPerformance` already called `record_change`; now also
  `themes.import.editor` on its null answer for our own themes, `kit_batch3.rs`). The imported
  theme case still hands back (Liquid render).
- The 15 TS does not record (documented, no row added): `products.generateHandle`,
  `blog.authors`, `orders.editPreview`, `inbox.aiAvailable`, `marketing.campaignPerformance`,
  `marketing.recommendations`, `shortLinks.trend`, `gstInvoices.bulkPrint`, `affiliates.trend`,
  `affiliates.ledgerCsv`, `affiliates.payouts.candidates`, `codRto.orders`,
  `codRto.returnReasons`, `media.usedIn` (all in TS `NOT_A_CHANGE`) and
  `salesChannels.testQuery` (a `test` name). Their handlers never called `record_change`.
- `writes.rs`: `NOT_A_CHANGE` was 2 of TS's 43 entries; now all 43 in TS's order, and the skip
  test is `recorded(path)`. This stops three rows TS never writes: `ai.writeProduct`,
  `ai.suggestKeywords` and `themes.proposeSection` called `record_change` (they are in TS's
  `NOT_A_CHANGE`).

What the flag changes on each route: `/api/v1` runs them as writes (behind the writes switch; a
role with any approval tick still hands back, v1.rs), `api_activity` stays per permission like
TS's `logTokenCall`. MCP `runAction`: on `dev` every write still hands back; with
`agent-passbacks`' `run_write` they run like the other 543. The MCP download route only serves
`V1_READS`, so it is unaffected.

**Checks.** `cargo test --bin api-rs -- not_a_change_matches_ts reads_as_writes_recorded_like_ts
catalogue_writes_are_spec_writes` (see the commit message for the counts), then the full crate.
`catalogue_writes_are_spec_writes` walks `mcp.json` and `V1_WRITES`: no catalogue write is a
read in `procs::spec`. `not_a_change_matches_ts` reads `activity.ts` and compares the set.

**Not verified.** No parity run (no servers or DB): `tools/v1_parity.ts` / `tools/mcp_parity.ts`
should send the 5 recorded ones and compare `store_activity` (summary, `resource_id` = `themeId`
for `themes.import.editor`, `changes.input`). `themes.import.editor` runs on every Customize open,
so TS logs a row each time; moving it (and `markets.suggestions`, `marketing.automations.mode`,
`themes.webPerformance`) to TS's `READ_PATHS` would be the better fix, but that is a TS change
for the owner to decide.

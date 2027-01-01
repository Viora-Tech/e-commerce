# api-rs MCP: four reads off the `DIFFERS` list, worker-rs outbox routes with Year recap (1 Jan 2027)

Branch `fix/api-rs-differs` (from `feat/api-rs-mcp`, with `feat/api-rs-v1` merged in for its
parity fixes `2d9f83ce0`). Not pushed.

## What changed

- `apps/api-rs/src/next_routes/mcp.rs`: `DIFFERS` is now only `staff.members` and
  `staff.invitations` (TS throws a Better Auth error for a call with no headers and Next answers
  500, a TS bug; they stay on TS). These four now run in Rust through MCP `runAction`:
  - `apps.list`: the 216 characters were the Forms app in the old `procs/shell_apps.json` (old
    description "Messages and advice: ... Submissions" against TS's new "Build forms to share as a
    link ..." text and its new pages `[id]`, `[id]/submissions`, "Contact messages"). Fixed by the
    `shell_apps.json` regeneration in `2d9f83ce0`.
  - `notifications.overview`: `year_recap` was missing from `procs/consts/message_catalogue.json`,
    so the list lined up one item off (`year_recap` vs `cod_confirm`). Fixed in `2d9f83ce0`.
  - `store.getStorage`, `inventory.locations`: key order, fixed in `2d9f83ce0`.
- `apps/worker-rs/src/jobs/outbox_relay/routes.json`: regenerated with
  `apps/worker-rs/tools/outbox/consts.ts` (run from `packages/core`); the only change is the new
  `year-recap` plugin (no hooks, no jobs), so the relay's behaviour is unchanged.

## Proof

- `apps/api-rs/tools/mcp_parity.ts` (copies made and dropped by the tool, api-rs on port 4691):
  `2751 same (6 after masking times), 3 different`. All four reads answered in Rust and matched,
  with no input and `{}` (`ok runAction apps.list 200`, ... in the verbose run). The 3 left are
  the known harness artifacts: `checkoutSettings.get` ×2 (`pincodeDirectory`, the PIN code file
  is found by api-rs but not by the in-process TS of a checkout without node_modules) and
  `apiAccess.activity {}` (ids of rows each copy made itself). A first run also showed
  `payments.testMode {}` with a different grant touch: the once-a-minute touch window falling
  between the two calls; it was the same in the second run.
- `apps/api-rs/tools/v1_parity.ts`: `514 of 531 listed reads are ported in api-rs`,
  `1394 same (17 after masking times/boundaries), 3 different`; the four reads are `ok` with no
  input and `{}`. The 3 left: `checkoutSettings.get` ×2 (`pincodeDirectory`, as above) and
  `documents.get {}`, a hand-back replayed TS against TS where the once-a-minute grant touch fell
  between the two TS calls (the same artifact as `themes.import.head` before), not api-rs.
- `python apps/worker-rs/tools/parity/run.py <worker-rs.exe> outbox-routes`:
  `SAME outbox-routes: routes.json matches tools/outbox/consts.ts`. worker-rs builds.

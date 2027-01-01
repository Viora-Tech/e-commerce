# api-rs answers the REST API's changes (`/api/v1`, group `v1-write`)

Branch `feat/api-rs-finish`. Off until `v1-write` is named in `API_RS_ROUTES`.

- `tools/v1_list.ts` now writes three lists into `src/next_routes/v1_list.rs`: reads (531),
  changes (637, `V1_WRITES`) and refused paths (166, `V1_REFUSED`: `apiTokenRefusal`'s
  "This needs a person" and sensitive settings). Regenerate after router changes.
- With `v1-write` on, a refused path answers TS's 403 before any token check; a listed change
  runs through the same procedure code the admin uses, with the token's scope cap, the
  activity row ("Sync script changed …", `store_activity` with `source = api`, or `mcp` for an
  OAuth token, and " · via <token name>"), the grant touch and the rate limit.
- Hands back (`501`, nothing written) when the role has any approval tick (TS may queue the
  change for approval), when the path is listed the other way round (read vs change), for
  methods other than GET/POST on a refused path, and for anything the procedure itself cannot
  answer exactly.
- `tools/v1_parity.ts`: new section 7 (`V1_ONLY=writes` runs only it) compares every change with
  a full-database diff (all public tables hashed, changed tables row by row), refusals, every
  listed change with a broken body, real changes with several tokens, and an approval tick.
  The harness now also clears the store `heavy` budgets before each case, skips
  `rust_handback` (api-rs's own log) in the diff, and compares a change's answer with its keys
  sorted (TS returns drizzle's declared column order, api-rs the table's own order; same keys
  and values). `v1_parity.ts` and `mcp_parity.ts` read only the `V1_READS` block as reads.

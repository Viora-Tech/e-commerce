# Account → Sessions works after the first day

**Bug:** Account → Sessions failed (TS answered 500, Rust handed back to TS) once the member's own
sign-in was older than one day. Better Auth's `listSessions` refuses a session older than its
`freshAge`.

**Fix:**
- `packages/api/src/services/account.service.ts`: new `memberSessions(db, userId)` reads the
  member's live sessions (not expired) from the `session` table.
- `packages/api/src/routers/account.ts`: `account.sessions` uses it instead of `listSessions`.
- `apps/api-rs/src/ba/people.rs`: the `freshAge` hand-back is gone; Rust answers the list.

Revoking a device still goes through Better Auth (`revokeSession`), unchanged.

**Checks:** api-rs `cargo check` clean; TS typecheck and Biome clean on the two files.

# api-rs: oRPC's input validation errors in Rust (31 Dec)

Branch `feat/api-rs-zod-errors` (from `origin/dev` 654d7c3e0). Rust only; api-rs is off on live.

## What changed

A Rust handler that finds its input bad used to hand back to TS ("input: x (TS gives the Zod
error)", and the shared `procs::bad_input` "input: x"), so TS could answer its 400 "Input
validation failed" with zod's `issues`. Now `src/main.rs` `run` keeps the input, and when the
handler hands back for an input reason, `src/zissues.rs` runs the procedure's issue program on the
raw input and answers the same 400 itself (byte-identical `issues`: zod 4.6.7 key order,
English messages, paths, nested `invalid_union` / `invalid_key` issues, `capSize`, the object JIT
rules, `when` / abort handling of checks, refine `path` / `params`, custom messages).

It keeps handing back when: zod would take the input (Rust's own check was stricter), the
input is `null` at the top (no input and `null` look the same to api-rs), or the program meets
something it cannot read exactly (a transform feeding a later check, a non-`u` regex on text past
U+FFFF, `toLowerCase` on non-ASCII, a refine reading through undefined...).

- `tools/zod_issues.ts` writes `src/zissues/programs.json`: one program per procedure api-rs
  names (quoted paths in `src/**/*.rs`, plus every procedure under a prefix Rust routes such as
  `reauth.`). 894 of 1370 have one. Left out (they keep handing back): a middleware before the
  input check that Rust does not copy (`heavy(...)` rate limits, dev-only guards), `can(P, also)`
  (the extra grant reads the raw input before zod), and schema parts not copied exactly: `z.date`
  (26), discriminated unions (16), `superRefine` (15), `z.url()` (10), records with listed keys
  (7), refines whose function is not a simple expression (~40), transforms that report issues.
- `tools/zod_issues_parity.ts` builds cases from the real input schemas (`~standard.validate`,
  what oRPC runs) and `zissues::tests::parity_cases` (ignored test, `ZISSUES_CASES=<file>`)
  compares byte for byte.
- `tools/wt_resolve.ts`: a Bun preload so the tools run in a worktree without node_modules
  (worktree sources, main checkout's packages, read only).
- `ba/invites.rs` (`invitations.accept`) and `ba/oauth_consent.rs` (`request`, `decide`) now
  check the session before the input, as `protectedProcedure` does before oRPC validates.
- `procs/zparse.rs`: `refine_holds` / `hook_holds` (public wrappers of the refine evaluator).

## Proof

- Parity: 37,154 cases (seed 20261231, 60 per procedure): 36,319 same, 0 different, 835 handed
  back. 70,818 cases (seed 777, 150 per procedure): 69,081 same, 0 different, 1,737 handed back.
  Both include valid inputs (Rust must find no issue) and ~80% zod refusals.
- `cargo test --bins`: 400 passed.

## Sites

Of the 219 call sites that hand back with "(TS gives the Zod error)" (direct or through a
file's helper), a static caller map ties 125 only to procedures that now have a program; those
answer the 400. The shared `bad_input("x")` sites of the 894 procedures answer too. Known
procedures that still hand back, and why: `purchaseDocuments.upload` (refine on two fields),
`account.updateProfile` (transform with ctx), `aftercare.createClaim(s)` (`z.url()`),
`notifications.previewDesign` and `platformApps.submitWhatsappTemplates` (refines calling
functions), `media.videoLink` (discriminated union), `devEmails.render` (dev-only middleware),
`pixels.create` (named-function refine), `store.updatePayments` (Set refine).

## Regenerate

```sh
cd packages/api
bun --no-env-file ../../apps/api-rs/tools/zod_issues.ts
bun --no-env-file ../../apps/api-rs/tools/zod_issues_parity.ts <tmp>/cases.json 60
cd ../../apps/api-rs && ZISSUES_CASES=<tmp>/cases.json cargo test --bins zissues -- --include-ignored --nocapture
```

Re-run both after a schema change of a ported procedure: a changed schema keeps its old program
until then (the test would show the difference).

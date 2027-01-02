# Rust zod string lengths counted as zod 4.6 does (code points); admin-spa test timeout

**What changed**

- `zodish.rs` (storefront-rs `actions/`, api-rs `procs/`, worker-rs `payment_settings/`, the
  three copies kept in step): `Z::Str` `.min/.max` now count **code points** (`chars().count()`,
  helper `zod_len`) instead of UTF-16 units. The brief assumed zod counts UTF-16 units
  (`s.length`). The installed zod (4.6.7, `node_modules/zod/v4/core/checks.js`) actually
  measures strings with `util.codePointLength`, so `"😀"` is 1 for `.max/.min/.length` (JS
  `.length` says 2). `storefront-rs/src/actions/account.rs` `zod_len` already counted this way.
  A Rust `str` holds no lone surrogates, so `chars()` gives exactly zod's count. New test
  `string_length_in_code_points_like_zod` in each copy (`min(2).max(2)`: "😀😀" and "a😀" pass,
  "😀" and "😀😀😀" fail).
- `apps/admin-spa/src/shared/lib/spa-shared.test.ts`: the `describe` has `{ timeout: 30_000 }`
  (vitest 4).

**Left alone**: `storefront-rs/src/actions/forms.rs` mirrors plain JS `.length` / `.slice(0, n)`
(`custom-form-types.ts`, `custom-forms.ts`), not zod. It already counts UTF-16 units, and
`js_slice` hands back to Next (`forms:surrogate`) when JS would cut a surrogate pair in half.
The test `surrogate_cut_hands_back` already covers that case. `account.rs` `js_cut` does the
same for `MAX_FIELD`.

**Checked**: `cargo test zodish` passes in storefront-rs, api-rs and worker-rs. The admin-spa
tests were not run (as asked).

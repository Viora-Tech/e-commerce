# Affiliates: signed program terms (30 Dec 2026)

Branch `affiliates-signed-terms`, from `origin/dev`. Not pushed.

## What changed

- **Signup page (shop, `/affiliate/signup`).** When the program has terms, the applicant now sees
  the full terms in a box, types their full name, draws a signature (finger or mouse) and ticks
  "I agree to the program terms". The signature box is the one company contracts use
  (`components/contract/signature-pad.tsx`, now with a `portal` look). Programs without terms
  work as before (just the tick).
- **Server check.** `signTerms` (`packages/plugin-affiliates/src/signed-terms.ts`) checks the
  name, drawing and tick with the contracts rule (`ContractSignSchema`) and refuses if the terms
  changed since the page opened (SHA-256 of the text shown).
- **Signed copy per affiliate.** New column `affiliate.signed_terms` (jsonb, nullable): the terms
  text exactly as shown, its hash, typed name, signature points, time, internet address and
  device (same as contracts keep). Later edits to the terms do not change it.
- **Admin, affiliate page.** New "Signed terms" card: signature, name, date and "View signed
  terms" (a popup with the text as signed). Nobody is asked to sign again. With no copy it says
  "Joined before signed terms" (or, for people the merchant added or who joined through Share
  and earn, that no terms were signed). No PDF: the contract PDF is built for contracts only
  (payment, start and end lines), so it was not reused.
- **Customer erase.** Keeps the terms text, name and signature; drops the internet address and
  device (`signed_terms - 'ip' - 'device'`), like signed contracts. Changed in both
  `packages/core/src/privacy/anonymise.ts` and the Rust copy (`kit_writes_money.rs`).
- **Rust (api-rs).** `affiliates.get` is answered by Rust, so it was ported: the `signedTerms`
  field is added in the same order (`name`, `at`, `signature`, `text`). A stored copy Rust cannot
  read hands back to TS. `tables.rs` has the new column.

## Migration

`0332_affiliate_signed_terms.sql`: `ALTER TABLE "affiliate" ADD COLUMN IF NOT EXISTS
"signed_terms" jsonb;`. Additive only. Journal `when` 1800300000000. Not run anywhere.
The new code needs this column, so the migration must run before the new Rust build or the
Next apps go live (normal deploy order).

## Not checked

- No database tests were run (the affiliates DB tests need `.env.test`). The new pure test
  `test/signed-terms.test.ts` passed (6 tests).
- Not tried in a browser.

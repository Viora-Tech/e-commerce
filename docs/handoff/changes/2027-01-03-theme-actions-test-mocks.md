# Theme-actions route tests: fakes for the new imports

**What changed.** `apps/storefront/src/app/-s/[storeId]/theme-actions/[action]/route.ts` gained three
imports on 2 Jan (`@/lib/account-review-actions`, `@/lib/self-service-actions`,
`@/lib/balance-actions`) for the Rust order page's review, Cancel / Change address and Pay balance
forms. The route's tests (`address`, `reorder`, `sign-out`) fake every module the route imports,
so without fakes for these they loaded the real modules and failed on the partial
`@commerce/core` mock. Added empty fakes for the three.

**Checks.** Storefront type check (TypeScript 7) passes on dev 48a1bff38; `vitest run` on the
theme-actions tests: 3 files, 24 tests pass; checkout, storefront-rs lib: 4 files, 56 pass.

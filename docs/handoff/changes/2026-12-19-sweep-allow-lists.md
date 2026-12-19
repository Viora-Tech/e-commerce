# Guardrail sweeps: agreed allow-list rows (19 Dec 2026)

The owner agreed to three groups of rows. Only the lists in `scripts/sweeps` changed, not how a
sweep works, and no shipped code.

- **`router-permissions`**, 12 rows: the ten sign-in handlers in `mobile-auth.ts` and the two sidebar
  pin handlers in `account-sidebar.ts`. Each was read: the three open ones are rate limited, the rest
  act only on the caller's own session or staff row. The sweep passes.
- **`dangerous-html`**, 9 rows: fixed icons and logos, a fixed script, escaped JSON-LD, theme CSS from
  checked values, and the Cart drawer's cleaned HTML and CSS. The sweep passes. Its rows are per file,
  so a second use inside a listed file is not caught; review those by eye.
- **`no-orphans`**, 177 names in 113 rows: exports only a test imports. Each row names the test. A
  reason with "no shipped code uses it" marks a leftover to delete or wire up.

**`no-orphans` still fails on 18 names**, left out because they are not "used only by tests":

- Nothing outside their own file imports them, tests included: `convertedToSale`,
  `ORDERED_ELSEWHERE_DAYS`, `CHECKOUT_FUNNEL_STEPS`, `ADDRESS_STEP_FIELDS`, `TrackingLinkUnreadable`,
  `cartLineTerms`, `socialLinks`, `invoiceLink`, `chatText`, `ALLOCATION_FAILED`. Dropping `export`
  fixes each. `brandColours` is used nowhere and can go.
- In real use in a way the sweep does not follow: `LoyaltyPlacements` and `labelContentBounds`
  (dynamic import), `mobileSession`, `mobileRefreshToken` and `mobilePush` (through `authSchema`),
  `backfillMissingSaleCosts` and `waimersLook` (scripts). The owner agreed to these 7 later the same day; they now have rows.

If a listed export loses its test, its row still hides it: delete the row with the test.

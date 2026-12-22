# Warranty claims: stop abuse, pending count, photos and videos (22 Dec)

Owner's 22 Dec feedback on warranty claims, items 1–3. On `dev`, not released.

## Stop abuse (`packages/core/src/returns/claim-guard.ts`)

- **Block from claims** per customer. Migration `0321_claims_block` adds `customer.claims_blocked_at`
  and `claims_blocked_by` (staff email). Admin: a "Warranty claims" card with a switch on the
  customer page, and "Block from claims" (red, asks first) / "Allow claims again" in the kebab of
  the claim page's Customer card, with "Blocked from claims by … on …". Route
  `aftercare.blockClaims` (`customers.write`). A blocked customer's `/account/orders/N/warranty`
  page and the claim choice on `/returns` show "Please contact us about a claim" with the shop's
  WhatsApp and email; `requestWarranty` refuses with `CLAIM_CUSTOMER_BLOCKED`. Staff can still
  open a claim for them.
- **Limit claims per customer**: Settings → Returns → Warranty claims, "Limit claims per customer:
  at most N claims in M months" (`warranty.limit`, off by default, 3 in 12). Counts the customer's
  claims (not cancelled) across orders; past it: `CLAIM_LIMIT_REACHED` and the same contact notice.
  The customer row is locked while checking, so two claims at once can not both pass.
- **One claim per item**: an open claim already used up the unit (`claimable`); now a unit whose
  claim was declined can not be claimed online again (`CLAIM_ITEM_REFUSED`).
- **Check this customer** badge (orange) on the Returns list (customer column, claims only), the
  claim page header and its Customer card, with "N claims and N returns in the last 12 months".
  Two or more claims, or two or more returns/exchanges, in 12 months. Never blocks.

All three refusals apply to shoppers only (`requestedBy: 'customer'`); guests can not claim online.

## Pending claims count

`store.shell` returns `claims` (warranty claims `requested` or `received`, `orders.read`); the
admin sidebar shows it on Orders → Returns like the Orders count.

## Photos and videos on the claim page

`claim-media-gallery.tsx`: thumbnails (video shows its first frame) open a large viewer
(shadcn Dialog, Previous/Next, arrow keys, "Open in a new tab"); videos play inline with controls
and a `video/mp4` / `webm` type. If the claim row carries `links` (the claim-form work adds them),
they show as links opening in a new tab; only http(s) links are drawn.

## Checks

- `packages/core`: `claim-guard.test.ts` (6, new), `warranty.test.ts` + `request-rules-db.test.ts` (23) pass.
- `packages/api`: `claims-guard.test.ts` (2, new: block/unblock with who, store scope, guard on
  `aftercare.get`, shell count), `aftercare.test.ts`, `store-shell.test.ts`, `returns.test.ts`
  pass (the last also had a stale `selfService` expectation, fixed).
- Storefront `returns-choices.test.ts` passes. tsc core (2 known old errors), api, admin clean;
  storefront clean except the claim-thread work in progress. Biome, `lint:shadcn`, my files in
  `lint:components` clean.
- Local DB: 0321 applied by hand and recorded (drizzle skipped it because 0322 was applied first).

## Owner to try on localhost

Block a customer on their page, then try a claim as them; turn the limit on with 1 claim; open a
claim with a video.

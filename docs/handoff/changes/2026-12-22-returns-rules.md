# Returns rules: what customers can ask for, one request per order, unboxing video, refund fee

Committed straight to `dev` (server side only; admin screens and the guest "Return or claim" page
come next). Migration `0320_returns_rules` (additive).

## What changed

- **Policy fields** (`store.returns`, `ReturnPolicySchema` in `packages/core/src/returns/policy.ts`),
  all with defaults so old saved JSON parses: `reviewEvery` (false), `onePerOrder` (false),
  `unboxingVideo` (false), `showLink` (true, only stored; the storefront reads it),
  `refundFee: { codPaise, prepaidPercent }` (0/0, `RefundFeeSchema` in `aftercare-rules.ts`).
- **Rules table** `warranty_rule` widened: kind `collection` + `collection_id` (FK, cascade),
  `refund_allowed`, `exchange_allowed` (default true), length 0 allowed. Saving a rule with length
  0 or null stores "no warranty" as null. One rule per collection (`warranty_rule_collection`).
- **Matching**: `aftercareRuleFor(defaults, rules, item)` in `aftercare-rules.ts`: product, then the
  oldest rule of a collection the product is in, then brand, then "All other products" (policy
  defaults). `exchange` is also false while the shop's exchanges are off. `warrantyFor` now calls it
  (`from` can be `'collection'`). DB side: `warrantyRuleRows` (oldest first), `productCollectionIds`,
  `listWarrantyRules` (adds `collectionTitle`, flags) in `warranty-rules.ts`; `lineAftercareRules`
  in `request-rules.ts`.
- **Shopper checks** (`checkShopperRequest`, `packages/core/src/returns/request-rules.ts`), called
  under the order's row lock from `requestReturn` (customer only), `requestExchange` and
  `requestWarranty` (customer only). Throws `ReturnRuleRefused` with code
  `RETURN_REFUND_NOT_ALLOWED`, `RETURN_EXCHANGE_NOT_ALLOWED`, `RETURN_ONE_PER_ORDER` or
  `RETURN_VIDEO_REQUIRED` and a plain message. A money-back return (refund or store credit) needs
  `refund`; one per order counts every return, exchange and claim on the order that is not
  cancelled (staff-made ones count, staff are never blocked). `requestReturn` takes `videoUrl`.
- **Review every request**: `qualifiesForAutoApprove` returns false.
- **Refund fee**: `suggestedRefund(ctx, id)` in `resolve.ts` returns `{ amountPaise, feePaise,
  goodsPaise }`; `refundFeeFor` is the pure maths (returns only, COD flat, prepaid percent of the
  returned goods, never more than the refund). `returns.get` adds `refundFeePaise`;
  `suggestedRefundPaise` stays (net amount). Store credit's cap is unchanged.
- **API**: `returns.savePolicy` takes the five new fields; `updateStoreReturnPolicy` now keeps any
  field the form did not send (before, an older form reset unknown fields).
  `aftercare.saveWarrantyRule` takes `kind: 'collection'`, `collectionId`, `refundAllowed`,
  `exchangeAllowed`.

## Tests

- `packages/core/src/returns/request-rules.test.ts` (pure, 10 tests): passed here with a no-DB
  vitest config.
- `packages/core/src/returns/request-rules-db.test.ts` (database): written, **not run** — the local
  Postgres was stopped. Run with `docker compose up -d --wait`, then
  `cd packages/core && TEST_WORKERS=1 bunx vitest run src/returns/request-rules-db.test.ts src/returns`.
- Typecheck: core (only the 2 known errors), api, db clean.

## Left to do

- Admin: rules screen (collection picker, refund/exchange switches, length 0), policy switches,
  "Refund fee −₹49" on the resolve card. The current warranty dialog sends no flags, so editing a
  rule there sets refund/exchange back to allowed until the admin is updated.
- Storefront: show `ReturnRuleRefused` messages (already `CommerceError`), a video field for
  damaged / wrong item, hide items whose rule says no.

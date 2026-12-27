# Order edit: pre-order sizes sell past stock (#1972)

**What changed**
- `holdAddedUnits` (`packages/core/src/order/edit-stock.ts`) now loads the added variants' pre-order
  settings (`draftPreorders`) and passes them to routing, like checkout and drafts. A size swap to a
  pre-order variant no longer fails with "insufficient stock"; stock goes into minus up to the
  pre-order limit, and the line is marked pre-order when it waits for stock (`markPreorderLines`).

**Checks**: `src/order/edit.test.ts` editOrder block 17/17, with a new pre-order case.

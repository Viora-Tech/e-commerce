# Replaced item on the old order: crossed out, Replacement row under it (22 Dec 2026)

Owner on 22 Dec, about the old order of a warranty replacement (live #2287, its Pulsar TenZ sent
again free in #2624): the small "Replaced" badge with "New one sent in #2624 · 21 Dec" should look
better. Picked design A.

What the order page shows now on the old order:

- The replaced product row is crossed out: name, price, "× qty" and line total struck through and
  muted, thumbnail faded. Screen readers still hear "Replaced".
- Directly under it, indented behind a return arrow, a "Replacement" row: same picture and name
  (same-item replacement), a bold green "Replacement" badge, then the variant and a link to the new
  order, "#2624 · 21 Dec" (the day it was sent; "#2624 · not sent yet" before that), and "× n" on the
  right.
- When only some pieces of a line were replaced (1 of 2), the old row is not crossed out; the
  replacement row says "× 1". Two claims on one line give two rows; it is crossed out once all
  pieces are replaced.
- Size or colour swaps (exchange) keep the "Exchanged" badge and "New one in #…" note as before.
- The new order (#2624) still shows "Free replacement · For #2287", unchanged.

No new API call: the new order's number, id and sent day already come with the order's returns
(`api.returns.forOrder`). No migration.

Files:

- `apps/admin/src/components/orders/order-requests.ts`: `LineMarks` gains `replacements` and
  `struck`, plus `NO_MARKS`; replaced pieces become replacement rows instead of a badge and note.
- `apps/admin/src/components/orders/order-line-replacement.tsx` (new): the Replacement row.
- `apps/admin/src/components/orders/order-lines-table.tsx`: strike-through and the rows under it.
- `apps/admin/src/components/orders/order-line-notes.tsx`: keeps the new fields on the free line.
- Copy: `replacement` in `apps/admin/src/data/order-requests.ts` and Hindi in
  `apps/admin/src/data/hi/order-requests.ts`; the unused `badges.replacedPart` is gone.
- Test: `apps/admin/src/components/orders/order-requests.test.ts`.

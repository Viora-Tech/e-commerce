# Cart drawer: suggestions picked by AI (17 Dec 2026)

On `dev`, not pushed, not live. Design: Figma `YmMNC5JOimqg61sI0eFI5a`, section 1348:2338.

## What changed

- **New page "Suggestions"** in the Cart drawer app, after Offers. AI reads each product page and
  proposes up to 4 products from the same shop, in order, each with a reason, plus what it left
  out and why. Shoppers see approved picks only. The storefront never calls AI.
- **Before a run** the page shows products to read, estimated credits and credits left. "Pick
  suggestions" does every active product, "Try on 5 products first" does five.
- **After a run**: tabs To check, Needs a look, Nothing fits, Live; Approve, Approve all (To check
  only) and Edit. The edit page removes, adds, reorders, puts back what was left out, or picks again.
- **Picking again** leaves approved and hand-changed products alone unless the merchant says so in
  the question that opens. What was approved stays in the cart until the new picks are approved.
- **Three switches** (leave out what is in the box, past orders only for products still sold, pick
  for new products too) and a **Never suggest** list.
- **Live cart order** (Automatic mode, `core/cart-upsell/view.ts`): the product's own related and
  complementary picks, approved AI picks, suggestion rules, same collection. Never-suggest products
  are skipped everywhere except in the merchant's own related picks. With no approved picks and an
  empty list nothing changes.

## How it works

- Runs use the bulk AI job tables and queue (`ai_job`, `ai_job_item`, kind `cartSuggestions`) and
  the same credit metering. Shared steps moved to `core/ai/job-steps.ts`. One run per store at a
  time, kept by a partial unique index. A crashed run's unfinished items are taken again.
- Candidates are this store's active products only (at most 300). Every returned reference is
  checked on the server: unknown, repeated, inactive, never-listed and the product itself are
  dropped (`packages/ai/src/cart-suggestions.ts`). Box contents are read from the page by code too
  (`box-contents.ts`), so a miss by the model still leaves the dongle out.
- Past-order pairs count only when both products are active and neither is on the Never list.
- New products: a worker sweep every 15 minutes (`apps/worker/src/cart-suggestions.ts`).
- **Credits**: the real instructions, this shop's product list and the average page length (up to
  120 pages sampled) at 3.3 characters a token, plus 320 tokens of answer, at the fast model's
  price. After 5 finished products the shop's own measured use replaces the guess. A run the
  credits cannot cover is refused.
- It follows the existing "write for many products" AI switch; there is no new AI setting.

## Migration

`0301_cart_ai_suggestions.sql`: tables `cart_suggestion` and `cart_suggestion_never` (store_id, RLS,
storefront cache triggers), a wider `ai_job.kind` check, the one-run index and the function
`stores_with_cart_suggestions()`. Additive. Applied to the local database only.

## Left to do

- **Put the Hitscan Hyperlight on the Never suggest list**: it is still an active product in the
  local copy of the shop, so AI may suggest it until then.
- Run "Try on 5 products first" on the real model and read the picks. Only the mock has been used.
- The local shop's cart drawer is not live; the page says so.

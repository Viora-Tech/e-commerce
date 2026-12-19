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

## First real run (17 Dec, later)

- All 5 products failed: Haiku 5.5 thinks by default and its thinking counts towards the output
  limit, so 900 tokens ended before the answer began. The limit is now 5,000, and the writers
  (5,000) and Ask AI (4,500) have the same room. A failed product now logs its error.
- One real call: 13,084 tokens in, 1,923 out, about 2 credits. The estimate expected half of that;
  it now uses the measured size (1.7 characters per token, 2,000 tokens out).
- A call that ends without an answer costs tokens that are not counted in the store's credits.

## Second real run and better instructions (18 Dec)

- **Run of 17 Dec 15:12** (5 products, about 8 credits): CARPE-X mouse good (grip tape, mousepad);
  X3 grip tape weak (arm sleeve and mousepad, reason "same brand", not the X3 mouse); 4K dongle one
  mouse only; Yuki Aim glass pad and the universal grip tape got nothing.
- **Cause**: the instructions, not the list, the token limit or parsing. All 258 products were sent
  (mice, sleeves, skates included), answers parsed, 711 to 1,691 tokens out. The rules only
  described picks for a main product ("parts made to fit this product"), so for a part (grip tape,
  dongle) the model found nothing that fits; "An empty list is a good answer" and "a part made for
  another brand does not fit" pushed it to empty lists and to same-brand picks.
- **Fix** (`packages/ai/src/cart-suggestions.ts`): think first what the shopper needs; the other
  way round for parts (the product it is made for, add-ons used alongside); a different kind of
  thing is never a replacement; brand does not matter and is no reason; follow the page's works
  with / does not work with list; most products have 3 or 4 picks, none only when nothing fits;
  reasons say how the two are used together. Test added in `packages/ai/test/cart-suggestions.test.ts`.
- **Local data**: Hitscan Hyperlight (discontinued, 0 in stock) put on the Never suggest list in the
  local database. Not done on live.
- **Re-run, same 5 products, 18 Dec** (9.4 credits, about 1.9 a product: answers are longer, about
  1,800 tokens with thinking):

| Product | Picks | Verdict |
| --- | --- | --- |
| Supergrip Grip Tape for X3 | X3 Gaming Mouse, PTFE Skates, Pulsar ES Arm Sleeve | Good (left out X3 CrazyLight, which the page says fits) |
| Pulsar 4K Dongle | X2H Mini Gaming Mouse, Universal Grip Tape, ES Arm Sleeve | Weak: one of many listed mice; grip tape and sleeve are loose for a dongle |
| Yuki Aim x Demon1 Glass Mousepad | Wraith Arm Sleeve, VXE Dragonfly V3 Mouse | Good (dot skates left out: in the box) |
| Supergrip Pre-Cut Universal Grip Tape | PTFE Skates, ES Arm Sleeve | Good (was empty) |
| Pulsar CARPE-X Medium Mouse | PTFE Skates, Universal Grip Tape, ES Arm Sleeve, ES2 Mousepad 3mm | Good, Needs a look: check the grip tape fits the shape |

- Picks stay `to_check`/`needs_look` locally; nothing approved, nothing live.
- The credit estimate (2,000 tokens out) is close to the new measured answers; no change.

## Parts: the products the page says it works with (18 Dec, evening)

- **Problem**: the 4K dongle page lists the mice it works with, but the AI picked one of them plus
  a universal grip tape and an arm sleeve; the X3 grip tape left out the X3 CrazyLight its page
  names.
- **Fix**: `packages/ai/src/works-with.ts` (new, pure) reads the page's "Works with" / "Fits" /
  "Compatible with" lines and its "Does not work with" lines, and finds the shop's products they
  name, word for word with versions joined ("X2 v2" = "X2V2"; "X2" never names an "X2 v3", "X2H"
  never an "X2H v3"; sizes and "mouse"/"gaming" ignored), never one the page rules out, up to 8,
  in stock first, then most sold in the last year. The product block of the message now carries
  "Products its page says it works with, in stock and best sellers first: p180 …; p101 …" (out of
  stock ones marked). The shop's list block is unchanged, so it stays the same for every product.
- **Rules added**: pick from that list first, several of them (they are the models it fits, not
  two things doing the same job), out of stock ones only when nothing else fits; an add-on next
  to a part must go on the same thing the part goes on, and a dongle, cable or charger has none,
  so an arm sleeve, grip tape or mousepad is a loose fit for it.
- **Facts** (`packages/core/src/cart-upsell/suggestion-facts.ts`): each candidate now carries
  `sold` (real orders in the last 365 days) and `inStock` (a visible variant with stock left, stock
  not tracked, or made from other items). Two extra queries per shop read, not per product.
- Tests in `packages/ai/test/cart-suggestions.test.ts` (works-with lists, ordering, the prompt
  line, the rules). The core DB tests were not run.
- **Re-run, 2 products, local database** (3.55 credits, about 13,400 tokens in and 1,400 to 1,600
  out each):

| Product | Picks | Verdict |
| --- | --- | --- |
| Pulsar 4K Dongle | X2H Mini, X2H Mini Mitsuri, X2H Mini Muichiro, X2H Medium RRQ (all "listed on the page as working with it") | Good: only listed mice, no loose add-ons. Left out X2H CrazyLight (not listed) and Tengen (size not named) itself |
| Supergrip Grip Tape for X3 | X3 Gaming Mouse, X3 CrazyLight, PTFE Skates, ES Arm Sleeve | Good: both mice the page names now picked |

- **Watch**: every listed mouse is out of stock in the local copy, so the dongle's picks are all
  out of stock there (the AI's reasons say so). Live stock differs; check what the cart does with
  an out-of-stock pick before approving such picks on live.
- Picks stay `to_check`; nothing approved, nothing live.

# Merchant app: Unfinished, Left checkout and Refund (20 Dec 2026)

Straight on `dev`. App only (`apps/merchant`): no API change, no migration. Every procedure used is
already on `main`. Figma: 1392:3117, 1392:3219, 1392:3305.

## Refund (`/refund/[id]`, from the order's "…" menu, in red)

- Rules in `lib/refund-plan.ts` (tested). One payment per refund, never above what is left on it.
- A tick adds the line's share of what was really paid, after discounts, as returns work it out.
  Shipping and fees have their own tick. Stock is not put back, and the page says so.
- Ways: the gateway only when `orders.refundOptions` says so; store credit (never expires); by
  hand. Gift card and store credit payments go back to the same balance.
- No double refund: the order is read again first, the try is saved on the phone
  (`lib/refund-mark.ts`) before the call, and it goes out once. An unclear answer locks the page,
  also after the app was closed, until the order shows the refund. After 2 minutes without it, the
  member is told to look at the gateway's website before trying again.
- A gateway's own refusal reaches the app as a server error, so it takes that same slow path.

## Unfinished (`/unfinished`, a row at the top of the Orders tab)

- Left checkout, Unpaid (shoppers' unfinished payments) and Drafts (the shop's own; a tap opens
  `/new-order?id=`). 7 days of baskets, then "Show the last 30 days".
- Unpaid opens a sheet with the pay link for WhatsApp. No pay link is offered when they say they
  paid, when money has to go back, or when it stopped waiting.

## Left checkout (`/left-checkout/[id]`)

- WhatsApp opens with the text filled in; nothing is sent by the app. It is not counted as a
  reminder. The customer's text is English in the Hindi app too.
- "With a code" lists running codes anyone can use on this basket (`worksFor`). Codes for chosen
  customers, products or states are left out. No code is made.
- Email goes through `orders.sendRecovery` after a confirm. The server also sends it on the shop's
  WhatsApp when that is connected and the customer agreed, and only once per basket.

## Checks

- Type check, Biome, `lint:components` for these files, all merchant tests.
- Not seen on a phone. No refund, email or message was sent.

# Velocity on product pages (EMI badge and sheet)

Follows `2026-12-22-velocity-bnpl.md`. Velocity has no plan terms API, so the product page works
the plan out from the Velocity app's own setting (owner, 22 Dec 2026). No migration.

## When it shows

The EMI & offers app shows Velocity the same way as Snapmint: Velocity is a new row in
Apps → EMI & offers → Payment gateways (switch off by default, greyed out until the Velocity app
is connected with a Merchant ID and Velocity is on in Payments). Tick it there to show it.

## What shoppers see

- Plan: the Velocity app's "Plan shown to shoppers" (Pay in 3, 4 or 6). Each part = price ÷ parts,
  rounded up to the rupee (₹10,000 in 3 → ₹3,334). Nothing paid apart.
- No cost: Velocity's fee is paid by the merchant, so the plan says "No cost" unless the shop adds
  a Velocity fee on the Connect page (then it never does, the Snapmint rule). If Velocity turns out
  to charge shoppers anything, switch this off in `velocity-plans.ts` (`noCost`).
- Banner under the price, when Velocity leads: tab "Pay later", mark "3x",
  "Pay in 3 of **₹3,334**", "[V] with Velocity · No cost", button "Buy with Velocity".
- Who leads the banner: Snapmint whenever it has a plan (the owner's 9 Dec rule), else Velocity
  (also no card needed), else card EMI. Card EMI keeps its slim "Card EMI from" line under the
  banner. With Snapmint and Velocity both on, Velocity is in the sheet only.
- Sheet: a "Pay in parts" section after EMI on UPI: row "Velocity", "3 parts of ₹3,334 · No cost",
  table "Plan | Each part" with "Pay in 3 | ₹3,334/part", note "Velocity decides if you can use
  it, and you finish on its page." Picked: "Velocity · Pay in 3", "₹3,334 a part". "Buy with EMI"
  opens checkout with Velocity picked (`?pay=velocity`).
- Cart and checkout line: "or ₹X/month with EMI" as before; "or pay in 3 of ₹3,334 with Velocity"
  only when Velocity is the only plan. Product tiles never show Velocity (its parts are not a
  monthly amount), and the line under the price never names it while a monthly plan exists
  (`cheapestOffer`).

## New Velocity app settings

Connect page: "Smallest order (optional)" and "Largest order (optional)", whole rupees, empty =
no limit (saved as `minOrderRupees` / `maxOrderRupees` in the key set being edited). Outside them
Velocity is hidden on product pages and its checkout row is blocked with "Velocity pay later can't
take this order amount" (`CheckoutMethod.limits`, `lenderBlockFor`).

## Logo

Our own neutral marks, no Velocity artwork: `app-logos/velocity.svg` (text wordmark, admin and
App Store site, `APP_LOGOS.velocity`) and `emi-logos/velocity-mark.svg` (a "V" tile, storefront
and admin). Swap in Velocity's official files if they send them.

## Files

- `packages/plugin-emi`: `velocity-plans.ts` (maths, limits, plan parsing), `offer.ts`
  (`EMI_PROVIDERS`, status, config), `offer-for.ts` (offer, `cheapestOffer`).
- `packages/blocks`: EMI types, view, sheet view (`parts` section, `bannerLead`), banner, sheet,
  row, copy `data/emi-offers.ts`.
- Storefront: `checkout-pay.ts`, `payments.ts`, `lender-block.ts`, `use-lender-visibility.ts`.
- Admin: EMI app gateway row and preview, Velocity Connect fields, copy + Hindi.
- `packages/payments-velocity`: the two optional fields and their check (`orderLimitRupees`).

## Checks run

vitest: plugin-emi (all), blocks EMI view/sheet/card tests and the new `emi-velocity-view.test.ts`,
payments-velocity `velocity.test.ts`, storefront `lender-block`, `checkout-pay`, `emi-tiles`,
`snapmint-badge`. tsc: plugin-emi, blocks, payments-velocity, storefront, admin, api, core (only
the 2 known old errors). biome on touched files, `lint:shadcn`, `lint:components` (no new errors).
Not checked on a page: look at a product with Velocity ticked on localhost.

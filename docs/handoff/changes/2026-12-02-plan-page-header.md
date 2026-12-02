# Settings › Plan: Shopify's header and banner, one plan action

Committed straight to `dev`. No migration. Owner: "fix the UI" (three buttons went to the same
place, and the trial notice was a flat grey box).

## What changed (matched to Shopify's Settings › Plan)

- Header is the title alone: the subtitle line and the "View all plans" / "Change plan" header
  buttons are gone (Shopify's Plan page has no subtitle and no header buttons).
- The trial, trial-over, payment-due and paused notices are Shopify-style banners: tone colour
  (info blue for the trial, amber for trial over / payment due, red for paused), icon, a bold
  title, one plain line, and the button under the text ("Pick a plan" opens the plans popup,
  "Pay now" opens the pay link).
- One plan action at a time: while trialing, the banner's "Pick a plan"; otherwise a "Change
  plan" button on the plan card, under the price (Shopify keeps it on the plan card).

## Files

- `apps/admin/src/components/billing/plan-page.tsx`, `current-plan-card.tsx` (`showChangePlan`)
- `apps/admin/src/data/billing.ts` + `data/hi/billing.ts`: `subtitle` and `viewAllPlans` removed;
  banners split into `*Title` / `*Body` pairs (`banners.due` kept, Settings › Billing uses it).

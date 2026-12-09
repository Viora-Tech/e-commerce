# EMI & offers: one Payment gateways card instead of a card per gateway

Branch `dev` (admin only, no migration, no API or storefront change).

## What changed

On `/apps/emi-pay-later` the separate Razorpay EMI, Snapmint and Cashfree EMI cards are now one
**Payment gateways** card (`apps/admin/src/components/apps/emi/gateways-card.tsx`):

- One short row per gateway (`gateway-row.tsx`): logo, name, a status chip and the on/off switch
  on the right (Cashfree keeps its "Connect Cashfree" button while not connected). Chip:
  **Ready** (connected and switched on), **Off** (connected, switched off), **Needs setup**
  (not connected, or Razorpay with EMI off at checkout). The switch sits outside the row's
  button, so switching does not open the row.
- Clicking a row opens that gateway's settings inside the card (shadcn Accordion from
  `@commerce/ui/shadcn/accordion`, single, collapsible). Opening one closes the other. All rows
  start closed.
- Gateways whose saved status is not `ready` sort to the bottom. The sort uses the server's
  status, not the unsaved switch, so a row does not jump when you flip it.
- Settings are unchanged: `razorpay-card.tsx` / `snapmint-card.tsx` became
  `razorpay-settings.tsx` / `snapmint-settings.tsx` (same fields, same `onChange`, card frame and
  head removed). Cashfree has no settings; its open row shows only its one-line description.
  `cashfree-card.tsx` and `provider-card-head.tsx` were removed.
- Placements, Offers, the live preview and the Setup checklist are as before.
- Copy: `emiContent.gateways` (title, help) and `provider.ready / off / needsSetup` replace the
  unused `provider.connected / notConnected / emiOff`; Hindi in `data/hi/emi.ts`.

## Checks run

- `apps/admin` typecheck: pass.
- `biome check --error-on-warnings` on the touched files: clean.
- `bun run lint:components`: no errors in the touched files (208 errors elsewhere, same as before).
- `vitest run src/lib/i18n.test.ts src/components/themes/customize/apps-panel-emi.test.tsx`:
  24 passed. There are no tests for the EMI settings page components.

## To check on localhost

Open `/apps/emi-pay-later`: one card with three rows; open Razorpay, then Snapmint (Razorpay
closes); flip a switch without the row opening; Save still saves gateway settings.

# COD & RTO app: clearer view names and the polished apps' layout

Branch `fix/cod-rto-layout` (from `origin/dev`). Owner approved 28 Nov 2026 (roadmap items).
No migration. Layout and naming only; no API or behaviour change.

## What changed

- Risky orders: the view "Medium" shows orders whose RTO risk level is medium
  (`filterWhere` in `packages/core/src/cod-rto/overview.ts`). Renamed to "Medium risk". The
  other views now say what they hold: "COD: no answer", "COD: waiting for answer",
  "All scored or checked" ("High risk" unchanged). Hindi updated in `data/hi/cod-rto.ts`.
- Risky orders (`components/apps/cod-rto/risky-orders-page.tsx`) moved from pill tabs over a
  hand-built table to `ResourceTable` with a `ViewSelect`, as Loyalty Members and Back in stock
  Sign-ups. The search narrows the orders on the page shown (number, customer, email); the API
  takes no search, so it does not reach other pages. "Only orders not shipped" moved to the
  header. Its own Previous / Next buttons became the table's pagination (copy keys removed).
- Overview, Return reasons and Settings sit in Essential's centred 50rem column, like the Loyalty,
  Affiliates and Back in stock homes.

## Tests

- No test files touch these pages. Typecheck of `apps/admin`, biome on the touched files and
  the component checker (no new findings) ran here.

## Second pass: plainer pages (owner, 28 Nov 2026)

The owner passed d44938a9b and asked for less design: "make it easy for users". Layout and copy
only; same API calls (Overview also reads `codRto.settings.get` for its status line).

- Overview: one status line under the title ("App is on · COD confirmation on/off"), three
  figures (Parcels returned, Risky orders to check = open high + medium, COD orders with no
  answer = pending + no answer), one main button "See risky orders" in the header beside the
  period. Removed: the second stat strip (confirmed rate, cancelled from link), COD vs prepaid
  RTO rate, goods sent back, the "Open orders by risk" card with its chips, the subtitle. The
  "no score yet" alert and the PIN code table stay.
- Risky orders: risk shows as one word (High / Medium / Low, `orders.riskWord`), no score; the
  COD answer is plain text instead of a dot chip. Subtitle "Check these before you ship."
- Settings: no page subtitle; each group has one short line (groups renamed "Risk levels" and
  "Checkout"); every hint is one line, with tag names and server details left out.
- Return reasons: shorter subtitle only.
- Copy keys removed with their Hindi: `overview.subtitle`, `codRate`, `prepaidRate`, `rateNote`,
  `rtoCost(Note)`, `confirmedRate/Note`, `cancelledByShopper/Note`, `riskTitle`, `riskHelp`,
  `settings.subtitle`. Added: `overview.appOn/codOn/codOff/risky/riskyNote`, `orders.riskWord`;
  `overview.waitingNote` is now a plain string.
- Checked: typecheck of `apps/admin`, biome on the touched files.

## Left to do / for the owner to check

- localhost:3200 `/apps/cod-rto`, `/apps/cod-rto/orders`, `/apps/cod-rto/returns`,
  `/apps/cod-rto/settings`.
- The COD confirm link is unchanged and still untested: turn on COD confirmation in Settings,
  place a COD order on the storefront (localhost:3100), open the link from the `cod_confirm`
  message; it lands on the storefront page `/cod/<token>`
  (`apps/storefront/src/app/-s/[storeId]/cod/[token]/page.tsx`). The answer shows in the
  order page's COD confirmation card and in Risky orders.
- If search across all pages is wanted, `codRto.orders` needs a `search` input (a behaviour
  change, left out here).

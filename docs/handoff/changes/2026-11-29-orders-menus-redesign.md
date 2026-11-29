# Orders: one shared actions menu, order page cleanup, compact orders list

Branch `feat/orders-menus-redesign` (from `origin/dev`). No migration. Owner approved 29 Nov 2026.

## What changed

- **One order actions menu.** `apps/admin/src/lib/order-action-menu.ts` holds every order action
  (`ORDER_ACTIONS`: id, group, icon, danger) in a fixed group order: Open, Ship, Payment,
  Organise, then installed apps under "Apps", then Cancel order last in red. `orderActionItems()`
  builds a menu from the actions that apply; the others are left out, never moved. Words live in
  `data/order-actions-menu.ts` (Hindi in `data/hi/order-actions-menu.ts`), with plural forms for
  the bulk menus and short ones under "Mark as".
  - Row ⋯ (`components/orders/order-row-menu.tsx`): now builds Open order / new tab / same
    customer itself (the `items` prop is gone from `orders-page.tsx`).
  - Order page More actions (`components/orders/order-actions.tsx`): Print packing slip moved
    in from its own header button.
  - Bulk Mark as and More actions (`components/orders/orders-bulk-actions.tsx`).
  - Placed by judgement: Copy order number in Open; Mark as delivered, Mark as unfulfilled, Mark
    as not delivered and Cancel shipment (icon PackageX, no longer red) in Ship; Mark as paid,
    Ask to pay online and Request balance in Payment; Restore order in Organise.
- **Order page** (Next step banner unchanged):
  - Header (`order-header.tsx`): title `#n` without the bag tile or the "via" chip; the line
    under it is "28 November 2026 at 11:47 pm from Online store" (the AI or social channel when
    there is one). The payment method is in the Payment card's details.
  - Payment card (`payment-card.tsx`): the title is the payment status; no Edit order (the
    header has Edit); Collect payment is the filled primary; one rule, between Total and Paid
    (`TotalsList` line `rule: false` drops a bold line's rule).
  - Side column (`order-side-column.tsx`): one panel of flat sections (`data-layout="sections"`)
    in one order: Notes, Customer, Shipping address, Tags, Where it came from, Invoices, Courier
    apps, Delivery option, Profit, apps.
  - Customer (`customer-card.tsx`): the big Copy all for courier button and hint are gone; the
    address is its own section whose small copy icon copies name, phone and address in courier
    order. Call / WhatsApp are 2rem icon buttons on the phone line (`ContactActions
    layout="icons"`).
  - Timeline: `Timeline dense` draws one line per event with the clock time on the right and any
    detail behind a chevron; the note composer is one growing line with Add note beside it.
- **Orders list**:
  - `ResourceTable density="compact"` (2.5rem one-line rows), `rowMutedStyle="text"` (done rows
    grey their text only, badges keep colour) and `rowStruck` (cancelled rows struck through).
  - Unfinished states (unpaid, authorised, partly paid, unfulfilled, partly fulfilled, To ship)
    draw a hollow ring instead of the dot (`StatusEntry.incomplete`, `StatusChip ring`).
  - Delivery column shows the method: the booked courier, else Local delivery / Pickup, else the
    checkout's shipping rate name, else Shipping. The list API adds `deliveryProvider`,
    `localDelivery` and `shippingRateName` (`order-list-page.service.ts`).
  - Header: compact 1.25rem title (`PageHeader titleSize="compact"`), Export as its own outline
    button, "Add order" renamed "Create order" (filled primary).

## Tests

- Admin and api typecheck pass. No test suites run on the branch (they run on dev). Tests that
  may need a look there: `order-totals.test.ts` (Total no longer carries a rule),
  `list-page-skeleton.test.tsx` (orders rows are now `h-10`).

## Left to do / for the owner to check

- On localhost: the three menus side by side, an order with a channel, a COD unpaid order
  (Collect payment), a cancelled and a delivered row in the list, the side column in dark mode.
- Skipped on purpose: the metrics strip with sparklines; other gap-report items the owner did not
  list (sticky header, prev/next arrows moved, Notes editing, Conversion & risk merge).

## Change after owner check (29 Nov)

The compact one-line rows were reverted: the owner keeps the original row height and the two-line customer and product cells. The `density="compact"` option stays in the table for other uses but Orders no longer sets it.

## Change after owner check (29 Nov, second round)

- **Group labels.** Every menu built from `orderActionItems()` (row ⋯, order page More actions,
  bulk Mark as and More actions) now shows a small muted label over each group: Open, Ship,
  Payment, Organise, Apps (`groupLabels`, copy in `data/order-actions-menu.ts` `groups` + Hindi).
  Cancel order stays last on its own with no label. The bulk More actions now also titles its
  app actions "Apps", like the other two menus.
- **Apps.** Nothing was removed: the installed apps' actions (`useOrderAppActions`) still reach
  all three menus, just before Cancel order, as on `origin/dev`. GST invoices declares them
  itself (`packages/plugin-gst-invoices/src/plugin.ts`): row and order page get "Generate GST
  invoice" and "Add to invoice queue" while the order has no invoice, "Email invoice to
  customer" and "Download invoice" once one is issued (`whenState`); bulk gets "Add to invoice
  queue" and the folded courier "Create shipment" under Apps, with Print invoices in Ship.
  The order page also keeps Run automation under Apps (the row menu never had it).
- **Order page cleanup reverted at owner's request** (`git revert fff3fa481`): header, payment
  card, side column, customer card and timeline are back as on `origin/dev`. Print packing slip
  stays inside More actions (part of the shared menu commit).

## Change after owner check (29 Nov, third round)

- **App actions in the menus.** On localhost the GST invoices items were there but sat at the
  bottom of a 20rem menu that scrolled, and the invoice-state ones only appear once
  `api.apps.orderStates` answers (a failed ask left them hidden for good). Now, while the states
  are unknown, the gated app actions show disabled instead of missing
  (`useOrderAppActions`), and opening the row ⋯ or the order page More actions asks again for
  states still unknown (`useOrderAppStates().retry`, `ActionMenu onOpenChange`).
- **Run automation** now also sits under Apps in the row ⋯ menu (first, as on the order page and
  the bulk bar) when the Automations app is installed (`OrderRowMenu automations`).
- **Order page Print** is back as its own header button as on `origin/dev`; Print packing slip
  is no longer in the order page More actions (bulk keeps Print packing slips).
- **Order menus' look (owner, Shopify's More actions as reference)**, the same in all three:
  `ActionMenu compact` + `ORDER_MENU_CLASS`: a "Search actions" box at the top that takes focus
  and filters as you type (groups with no match drop out with their label;
  `action-menu-search.tsx`, `action-menu-filter.ts`), 0.8125rem one-line items cut with an
  ellipsis and the full text in a tooltip when cut (`layout/truncated-text.tsx`), 0.75rem group
  labels, 2rem rows with a light rounded hover, 15rem wide, at most 20rem tall (or the room on
  screen) with smooth scroll inside, rounded with a soft shadow on the popover colour. App
  actions show the app's own logo (`AppLogo`, via `ActionItem.media`). Copy: `search`,
  `noMatches` in `data/order-actions-menu.ts` + Hindi.
- **Orders bulk bar buttons** are shorter: 1.75rem tall, 0.8125rem text, 0.875rem icons
  (`ResourceTable bulkBarCompact`, `COMPACT_BAR_BUTTON` in `selection-bar.tsx`). Other lists
  keep their bar as it was.
- Not done: the cut-text tooltip opens on hover only (keyboard focus sits on the menu item, and
  its accessible name is already the full text).

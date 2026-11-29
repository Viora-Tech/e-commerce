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

## Order page right column (owner, 29 Nov; Figma "Order page · Right column review (29 Nov)")

Separate cards kept (change 1, one panel, skipped: the boxed cards and gaps stay as our look).
Card order: Notes, Customer, Shipping address, Conversion, Delivery option, Profit, Invoices,
Courier orders, apps, Tags (`order-side-column.tsx`). Left column unchanged.

- **View more details** toggle: `layout/more-details.tsx` (copy `viewMoreDetails` /
  `viewLessDetails` in `data/layout.ts` + Hindi).
- **Profit**: one line "profit · margin · Estimated"; breakdown, notes, fee-rate link and the
  courier charge box behind View more details.
- **Delivery option**: route + insured/promised line; the service line and margin rows behind
  View more details.
- **Conversion** (`conversion-card.tsx`, replaces "Where it came from" on the order page only;
  drafts and abandoned checkouts keep `sale-source-card.tsx`): icon rows Fraud risk (COD & RTO
  risk level, when the app is installed and scored), Source, Landing page; came from, source /
  medium, visited, campaign, affiliate behind View more details. Agent/social sales keep
  `SalesChannelCard`. Copy `saleSourceContent.conversion` + Hindi.
- **Customer**: name, order count, email, phone; ⋯ holds Edit customer, Copy for courier (name,
  phone, address, city, state, PIN), Call, WhatsApp (click-to-chat dialog), Change customer.
- **Shipping address** card (`shipping-address-card.tsx`): name, address, phone, billing
  address; copy icon + ⋯ Edit address. Helpers in `order-address.ts`.
- **Invoices** (GST app card): one line "No invoice yet · Add to queue", "In the invoice queue ·
  Open queue", or "INV-12 · ₹x · Download invoice"; slips, buyer GSTIN, regenerate, all
  invoices and settings in ⋯. Credit notes and the change guide unchanged.
- **Sessions and First session (change 8)**: migration `0274_order_visitor_id.sql` (journal
  `when` 1796220000000, after origin/dev's 0273) adds nullable `cart.visitor_id`,
  `order.visitor_id` and index `marketing_session_store_visitor`. The storefront stamps the
  cart with the `wc_vid` id (analytics consent only, `discoveryVisitor`) on the first add and
  at checkout (`setCartVisitor`); `placeOrder` copies it to the order; privacy erase clears
  both. `orders.sessions` (`routers/order-conversion.ts`, core `marketing/order-sessions.ts`)
  counts the visitor's `marketing_session` rows up to `placed_at` and names the first one's
  source. Only new orders have it; older ones hide the two rows. Run `bun run db:migrate`.
- **Edit the order note (owner, 29 Nov: "how can I add notes?")**: a pencil on the Notes card
  opens `order-note-dialog.tsx` (textarea, Save / Cancel, blank clears). New
  `orders.updateNote` (`routers/order-contact.ts`, `ORDERS_WRITE`) calls core
  `updateOrderNote` (`order/note-edit.ts`): saves `order.customer_note` (the checkout note
  field, also printed on the packing slip; max 1000) and adds a timeline line "Note updated" /
  "Note removed" with the staff email as author. The card shows the note on one line (full text
  on hover); empty state "No notes". Copy in `orderNotesCardContent` + Hindi.
- **Smooth View more details (owner, 29 Nov)**: `layout/more-details.tsx` is now a Base UI
  Collapsible (the repo's shadcn `collapsible`): height via `--collapsible-panel-height` plus a
  fade, 200ms ease-out, chevron turning with it, `motion-reduce` opens at once. Spacing sits
  inside the panel so cards below glide instead of jumping. Profit, Delivery option and
  Conversion all use it.
- **Orders list partly back to dev (owner, 29 Nov)**: kept text-only muting of done rows (`rowMutedStyle="text"`) and the Delivery method column. Put back as on origin/dev: cancelled rows strike only the order number and total (`rowStruck` / `ROW_STRUCK` removed), solid status dots (ring chips and `incomplete` removed from `status-chip.tsx`, `status-label.tsx`, `data/status.ts`), and the old list header (no `titleSize`, no separate Export button, "Add order", `HEADER_ACTIONS = 2`).

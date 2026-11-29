# Sidebar: pin apps and sales channels (Shopify's sidebar)

Owner, 30 Nov 2026: the sidebar's Apps and Sales channels groups work like Shopify's.

- **Headings**: "Sales channels ›" and "Apps ›" are small grey headings with more space above
  (`components/nav-group-heading.tsx`). "Apps ›" opens Installed apps (`/apps`). There is no
  sales channels list page, so "Sales channels ›" opens a menu of every channel the member may
  open, pinned or not. The old "View more" row under Apps (and the `viewMoreApps` copy) is gone.
- **Pinning**: hovering an app or channel row (or tabbing onto it) shows a Pin / Unpin button on
  its right (`nav-section.tsx`, aria-label "Pin Online store" / "Unpin Online store"). Touch
  screens show it all the time. Pinned rows always show. An unpinned row is hidden, except while
  the page on screen is inside it: then it shows with a small dot on the right.
- **Rules** (`apps/admin/src/lib/sidebar-pins.ts`, tested in `sidebar-pins.test.ts`): a row's key
  is its section path (`/apps/<id>` for an app, `/online-store` for a channel). A member who
  never pinned anything has no list (null): every channel and the three most recent apps (the
  rows the sidebar showed before) count as pinned. The first Pin or Unpin turns that default into
  the saved list. Apps are listed in installed order.
- **Storage**: per member per store, on the server: new nullable `store_member.sidebar_pins`
  jsonb column, migration **0281_member_sidebar_pins** (additive). Read in `store.shell`
  (`packages/api/src/routers/shell.ts`, so the layout has it on first paint, no flash); saved by
  `account.setSidebarPins` (and read by `account.sidebarPins`) in
  `packages/api/src/routers/account-sidebar.ts`; queries in
  `packages/api/src/services/sidebar-pins.service.ts`. The `account` namespace is excluded from
  MCP (people only). Saving is optimistic (`hooks/use-sidebar-pins.ts`): the row moves at once,
  a failed save puts it back and shows a toast.
- The shell's statement budget in `admin-page-statements.test.ts` went from 23 to 24 (one
  indexed read of the member's own staff row). `store-shell.test.ts` covers the pins round trip.
- Icons `Pin` / `PinOff` added to `packages/ui/src/icons-more.tsx`.
- Not done: the collapsed icon rail hides both headings (like the other group labels), so there
  the full app list is reached from the expanded sidebar or the command palette.

# Settings: Shopify's settings sidebar, Roles, Plan and Billing split; Appearance removed

Owner's directions of 1 Dec 2026 after comparing our Settings with Shopify (dev store
`cairn-andtrail`). Straight on `dev`, no migration, no API change.

## Settings mode sidebar
- Anywhere under `/settings` the main sidebar becomes the settings menu (`admin-sidebar.tsx`
  switches on `isSettingsPath`): "‹ Settings" at the top goes back to the last admin page you
  opened (`hooks/use-settings-exit.ts`, kept in sessionStorage; Home when unknown), the settings
  search under it, then Overview and the six groups (`settings/settings-sidebar-nav.tsx`).
  Leaving Settings brings the normal sidebar back.
- Each row shows only to members who may open it: `SettingsSection.permission` in
  `data/settings.ts` (Staff `staff.read`, Activity log `activity.read`, the rest `settings.read`).
- A section's `children` list under it while it is open (Staff › Roles).
- Collapsed rail: icons with tooltips. Phone drawer: the same menu. Phones also keep
  `settings-nav.tsx` (search on the home list, "‹ Settings" elsewhere).
- The in-page settings column is gone: `settings/layout.tsx` + `settings-frame.tsx` now give every
  settings page one centred column (`PageBody width="form"`, 52rem).

## Appearance
- Removed from Settings (nav entry, home tile). `/settings/appearance` redirects to `/settings`.
  Light/dark stays in the top-bar toggle and the account menu; accent stays at
  Account › Appearance. The `routes.settings.appearance` key is gone.

## Staff and Roles
- Roles has its own page, `/settings/staff/roles` (`staff/roles-page.tsx`, `roles-card.tsx`):
  Shopify's Roles list (Name, Type built in / custom, Users), Create role, delete for custom
  roles. `routes.settings.staffRoles()` points there; an old `?open=roles` link redirects.
- The Staff page keeps our members and invites rows, with a "Roles" row to that page.
- Role page permissions are Shopify's Add role layout (`role-permissions.tsx`,
  `role-permission-group.tsx`): search, "Select all permissions", "Expand all", an accordion row
  per area with a tri-state checkbox and "n/m", a checkbox per permission (Shopify's wording in
  `staffContent.roleForm.actions`: View, Create and edit, ...). Our "Ask first" rides on the same
  row as a small second checkbox. Rules unchanged (`role-access.ts`, new `setGranted` for the
  group and select-all boxes, tested). Assigning a role stays on the Staff members table.
- `role-area-table.tsx` (the Off/Allowed/Ask first radio grid) is deleted.

## Plan and Billing
- Settings shows two entries, as Shopify: **Plan** (`/settings/plan`, `billing/plan-page.tsx`,
  our "Current plan" and "Apps and your plan" cards unchanged, banners, Change plan) and
  **Billing** (`/settings/billing`). Change plan moved to `/settings/plan/change`;
  `/settings/billing/plans` redirects there.
- Billing copies Shopify's page (`billing/billing-page.tsx`): "Billing profile" top right,
  "Current billing cycle" card (projected next bill from `projectNextBill`, its dates, and how it
  is paid, linking to the profile), then "Past bills" with Export bills (CSV), status tabs
  (All / Paid / Open / Cancelled) and one table of plan, per-order fee and app bills
  (`lib/billing-lines.ts`, tested) with Pay / View / CSV per row.
- `/settings/billing/upcoming`: the cycle card and its Breakdown (plan, fees, renewing apps,
  subtotal, GST, running total).
- `/settings/billing/profile`: Payment method (UPI AutoPay row), Invoices (contact email, link to
  Store details), Currency (INR).
- Deleted: `bills-card.tsx`, `usage-bills-card.tsx`, `next-bill-card.tsx`. Copy:
  `data/billing-page.ts` + Hindi `data/hi/billing-page.ts`.

## Not copied (no real data behind them)
- Shopify's "Create expense report", bill search/sort, bill checkboxes, "Failed/Processing/
  Refunded" tabs (we have no such bill states), a Tax ID (GSTIN) on our own bills, role
  "Category", Users "Security" column, Plan page "Delete store" (it lives in Store details).

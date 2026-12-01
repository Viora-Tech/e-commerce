# Apps pages copied from Shopify (1 Dec 2026)

Owner-approved scope: the four Apps pages only. The insides of our apps are unchanged.

Reference: Shopify admin (owner's dev store) Settings › Apps, the sidebar Apps menu and its
"Picked for you" dialog, apps.shopify.com home, an installed app's frame (glide-setup) and an app's
details page. Shopify's own install page was not opened (it is only reached through an Install
button, which we do not press on the dev store); it was matched from its known layout.

## /apps (Apps list)

- Title "Apps" (was "Installed apps"); `PageBody width="form"` like Shopify's centred list.
- Header: Develop apps (developer docs, first-app guide, new tab) and App Store (now in-admin
  `/apps/store`).
- Shopify's yellow banner (`installed/apps-attention-banner.tsx`) for apps that need setup or
  report a problem, with "Open <app>". Replaces the status pills strip (`status-pills.tsx` gone);
  the All / Connected / Needs setup / Error view menu inside the table stays.
- Columns: App (icon, name, maker, Needs setup / Error / Untested chips) and Last activity.
  "Can access" and "Installed" moved to View details (the permissions dialog) only;
  `accessNames` / `accessDetail` removed from `lib/app-access.ts`.
- Row "…": Open app, View details, Settings (or Connect account), Pin to sidebar / Unpin from
  sidebar, Get support (the app's setup guide), Disconnect, Uninstall (confirm). Bulk uninstall
  kept.
- `/apps?details=<id>` opens that app's details (the frame's Manage app).

## /apps/store (App Store, in the admin)

- Was a permanent redirect to the App Store website (decision of 23 Oct); now a page again, as
  Shopify's App Store home / "Picked for you": search, category pills, "Picked for you" (top app
  of the first three categories with something to install), "More apps your business might need"
  (other companies' apps), "Made by Koomerce" (our apps, installed ones with Open), and
  "Discover more in the Koomerce App Store" (the website, new tab). `?category=` opens one
  category.
- Cards: icon, name (opens the listing), price for this store (Free, ₹/month, Included in your
  plan, Bought) · category, Installed chip, tagline, round Install button (→ `/apps/install`).
  No ratings: we have none.
- Data: `lib/app-store.ts` joins `apps.list` with `@commerce/core/app-catalogue` (tested in
  `lib/app-store.test.ts`).

## /apps/install?app=<id> (install page)

- A full page (`install/app-install-page.tsx`) instead of the dialog over the list: icon, name,
  maker · category, Untested chip, Cancel / Install top right and again at the bottom; cards
  "This app will be able to" (View store data / View and edit store data, from the app's declared
  access), "What it adds", "Privacy details" (what the outside company receives), "Plan" (free,
  included, paid until, or price + plan it is included from; connect-first note).
- Install: a plain app installs here and opens. A paid app (buy) or a connect-first app continues
  in the existing install dialog, now with `confirmed` (skips its Permissions step: connect →
  install → Done). The multi-store picker is unchanged. Already installed → redirect to the app;
  unknown id → `install/unknown-app.tsx`.

## App frame (every /apps/<id>/…)

- `app-frame-bar.tsx`: slim sticky bar edge to edge: app icon + name, the app's status pill and
  primary action (were floating top right), then the "…" (`app-frame-menu.tsx`): Manage app,
  Settings (when the app has a settings page), Pin to sidebar / Unpin from sidebar, Uninstall
  with confirm. Also on full pages (connect, welcome); not on editors that fill the window
  (registry `frameless`: Automations workflow editor, Cart drawer editor).
- This replaces the 25/29 Nov "no title row, no floating …" layout. Removed:
  `app-shell-actions.tsx` (makeRoom), `app-shell-context.tsx`, `app-uninstall-button.tsx`. The GST
  Queue's own "…" keeps only "Add orders by number" (Settings / Uninstall are in the bar).
- Pins: the sidebar publishes its pins through `lib/sidebar-pin-store.ts`
  (`components/sidebar-pin-publisher.tsx`); `hooks/use-app-pin.ts` reads them, so Pin/Unpin in
  the frame and list moves the same sidebar row and saves through `account.setSidebarPins`.

Copy: `data/apps-pages.ts` + Hindi `data/hi/apps-pages.ts`. No backend or migration changes.

## Follow-ups

- Shopify's app details page (activity, privacy, history) is our View details dialog; a full
  details page was not built.
- Pre-existing dev console error on connect pages: Base UI "nativeButton" warning in
  `CourierConnectGuide` (not from this change).

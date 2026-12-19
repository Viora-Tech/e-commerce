# Merchant app: V2 look, light and dark, accent from the admin, real logo (19 Dec 2026)

Straight on `dev`, not released. `apps/merchant` only: no API change, no migration, no new npm
package. Design: Figma admin file, page "Mobile app · Merchant", V2 set.

**Not seen on a phone yet.** Checked with the type checker, Biome, the component checker, unit
tests of the pure functions, and by compiling the NativeWind classes.

## Colours and mode

- `src/lib/palette.ts` holds every colour by name for light and dark. The accent is not fixed: it
  is the member's `effective` colour from `appearance.get`, turned into a palette by the admin's
  own `deriveAccentPalette` (`@commerce/core/admin-accent`). No colour chosen = neutral:
  near-black in light, near-white in dark. Dark values follow `.dark` in
  `packages/ui/src/styles.css`.
- The accent pair depends on what it sits on: `accent` on the page and white cards,
  `night-accent` on black cards and the tab bar, `strong-accent` on the open filter pill. Thin
  lines (the sales graph) fall back to ink when the accent is too pale for white.
- `ThemeProvider` sets the CSS variables behind the Tailwind classes, the navigator's colours, the
  window background, the keyboard and system dialogs. `useTheme()` serves icons, SVG and shadows.
- The accent is cached per store in `expo-secure-store` (`koomerce.accents`), painted before the
  splash goes, read again on opening or switching a store and when the app returns to the front,
  and forgotten on log out. Log in is always neutral.
- Store tab › Appearance: Light, Dark, System, saved on the phone (`koomerce.themeMode`).
- `appearance.get` is a `storeProcedure` with no permission of its own, so the app's Bearer login
  may call it like the other store reads. Read from the code, not called against a server.

## Logo

`src/lib/brand-mark.ts` carries the mark's path; a test compares it with `packages/ui/src/brand`
and the admin's `icon.svg`. `assets/images` has the app icon (1024, opaque), the Android adaptive
and monochrome icons, the notification icon and the two splash pictures, rendered from that path.
They need a new build to show; Expo Go shows its own.

## Screens

- **Home**: hero with sales today, change against the same weekday last week, graph up to this
  hour, orders / visitors / conversion under it; three count tiles; black Next step card. The
  change compares complete hours only (a second `dashboard.analytics` call for that day).
- **Orders**: All, To ship, COD, Unpaid with counts; initials, two chips per row, and the day's
  total. The total shows once the whole day is loaded and leaves out cancelled and test orders.
- **Order**: one hero card with customer, total, chips, Create shipment and the delivery option.
- **Store**: black store card with Switch store, customer count, Order alerts row, Appearance.
- **Order alerts** is now its own page (`/order-alerts`) with a preview, the same switches and
  test, quick amounts and a clear button. Changes still save at once, so there is no Save button.
- **Log in**, empty and loading states restyled.

## Left out of the design

No data or no screen behind it yet: bell on Home, search and filter buttons on Orders, the order's
"…" menu, Store header settings button, rows for Shipments, Returns, Discounts, Analytics and
Settings, theme name on the store card, arrival date on an order, "COD to confirm" and "low on
stock" counts (Home keeps COD to ship and out of stock), "Label ready" chip, WhatsApp events in
the timeline, sample alert and QR scan on Log in, and the in-app new-order banner (the phone's own
banner still shows).

## For the next person

- `@commerce/core` was added to `apps/merchant/package.json` and, by hand, one line in `bun.lock`.
  It resolves from the root `node_modules` today; the next `bun install` links it.
- Run `expo start` once: it rewrites the git-ignored `.expo/types` with the new route.
- Check on a phone: both modes, a coloured and the neutral accent, switching mode while a page is
  open, keyboard on Log in on a small phone, Hindi.

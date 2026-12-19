# Merchant mobile app started (18 Dec 2026)

New workspace `apps/merchant` (`@commerce/merchant`): the Koomerce merchant app in Expo for
iPhone and Android. Not installed or run yet on this machine (no `bun install`, no build): the
owner installs and opens it on the phones with Expo Go (`apps/merchant/README.md`).

## Stack

Expo + TypeScript, expo-router (routes in `src/app`), NativeWind v4 (Tailwind 3 classes, rem =
16 dp via `inlineRem`), TanStack Query, `@commerce/api/client` (oRPC over fetch, same router as
the web admin), `@commerce/money` and `@commerce/dates` for rupees and IST dates, Geist font
(`@expo-google-fonts/geist`), lucide icons at stroke 1.5. Copy in `src/data` with a Hindi overlay
in `src/data/hi` (Store tab › Language).

## Design

Figma admin file, page "Mobile app · Merchant", premium set: P1 Home `1315:163`, P2 Orders
`1315:258`, P3 Order `1315:368`, P6 Store `1315:549`, P19 Log in `1327:544`, P20 Empty and
loading `1327:558`. Double-bezel cards (`tray-card.tsx`), floating dark pill tab bar
(`tab-bar.tsx`), pill buttons with arrow circle (`pill-button.tsx`).

Deviations: tabs follow the Figma bar (Home, Orders, Products, Search, Store); Customers opens
from the Store tab. Left out because nothing behind them works yet: Home's bell, Orders search
and filter buttons, order page "..." menu, "Scan QR from computer" on Log in, the Store rows
other than Customers. Products, Search, Customers show a "Coming soon" card.

## Sign-in

Uses the token login from `2026-12-18-mobile-token-login.md` (`mobileAuth.requestCode`,
`verifyCode`, `refresh`, `stores`, `switchStore`, `signOut` on `/api/rpc`). Tokens in
expo-secure-store; every call sends `Authorization: Bearer`; a 401 refreshes once (one refresh
shared by parallel calls) and retries; a failed refresh signs out. A member with several stores
(or none picked) lands on `/stores`. Switching store clears the query cache.

The app's types read `ApiClient['mobileAuth']`, so its typecheck needs that router merged
(it was uncommitted in the working tree when this was written).

## Screens

- Home: today's sales, change vs yesterday, hourly line, orders / visitors / conversion
  (`dashboard.analytics` for today); to-dos: ready to ship (`orders.tiles`), COD to ship,
  out of stock (`dashboard.summaryExtras`); next-step card. A role without analytics sees a note.
- Orders: To ship / COD / Unpaid / All (the admin list's own filters), grouped by day, 25 a page
  with Show more, pull to refresh, loading and empty states.
- Order page (read only): status, items and totals, customer with call and WhatsApp, payment,
  ship-to and shipment with AWB and Track, timeline with notes. "Create shipment" says to use
  the computer for now.
- Store tab: store card (opens the switcher), Customers, Language, Sign out.

## To run (owner)

`bun install` at the root, then in `apps/merchant` `bunx expo install --fix`, start the admin
(`bun run dev` in apps/admin), then `bunx expo start --go` and scan the QR code with Expo Go.
Not yet checked on a device: fonts, shadows (`boxShadow` needs the new architecture), the
QR/LAN flow, Hindi layout.

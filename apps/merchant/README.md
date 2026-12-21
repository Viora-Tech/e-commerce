# Koomerce merchant app (Expo)

The store owner's phone app for iPhone and Android: Home, Orders, Products, Search, Store, plus
shipping and packing, returns, customers, inbox, discounts, analytics, serial numbers, purchase
orders and new-order alerts. Design:
Figma admin file, page "Mobile app · Merchant", the V2 set.

Stack: Expo + expo-router (routes in `src/app`), NativeWind (Tailwind classes), TanStack Query,
and the same admin API as the web (`@commerce/api/client`, oRPC over fetch) signed in with a
bearer token from `mobileAuth` (email code, see
`docs/handoff/changes/2026-12-18-mobile-token-login.md`).

## First time

From the repo root (once):

```sh
bun install
cd apps/merchant
bunx expo install --fix   # lines the Expo package versions up with the installed SDK
```

## Run it on your phone with Expo Go (no build, no accounts)

1. Install **Expo Go** from the App Store (iPhone) or Play Store (Android).
2. Put the phone and the computer on the **same Wi-Fi**.
3. Start the admin on the computer: `bun run dev` in `apps/admin` (port 3200). The app calls it
   at `http://<computer's LAN address>:3200`, which Expo works out by itself. To use the live
   shop instead, set `EXPO_PUBLIC_API_URL=https://admin.koomerce.app` before the next step.
4. In `apps/merchant`: `bunx expo start --go` (or `bun run start`). A QR code appears.
5. **iPhone:** open the Camera app and point it at the QR code, tap the banner.
   **Android:** open Expo Go and tap "Scan QR code".
6. Sign in with your Koomerce email; the 6-digit code arrives by email as on the web.

If the phone cannot connect (office Wi-Fi blocks devices from seeing each other), run
`bunx expo start --go --tunnel` instead; the API URL must then be set to the live admin.
Windows may ask to let Node through the firewall the first time: allow it on private networks.

## Builds for the stores (EAS)

Needs: an Expo account (free), an **Apple Developer** account (99 USD a year) for iPhone and a
**Google Play Console** account (25 USD once) for Android.

The project is linked (`extra.eas.projectId`, account `kuldeepsaini_2311`). EAS gets a small copy of
the app, never the whole repo. The copy script puts in only the shared files the app uses:

```sh
bun apps/merchant/scripts/pack-for-eas.ts <new folder outside the repo>
cd <that folder> && npm install
export EAS_NO_VCS=1 EAS_PROJECT_ROOT="$PWD"
npx eas-cli build --profile preview --platform android   # an .apk to install directly
npx eas-cli build --profile preview --platform ios       # needs the Apple account; installs via link
npx eas-cli build --profile production --platform all    # store builds
npx eas-cli submit --platform ios      # to TestFlight / App Store
npx eas-cli submit --platform android  # to Play Console (first upload is by hand in the console)
```

New-order alerts on a built Android app also need Firebase
(`docs/handoff/changes/2026-12-18-merchant-app-order-alerts.md`).

Profiles (`eas.json`): `development` (a dev build with your own native code, run with
`bun run start:dev-client`), `preview` and `production` (both call the live admin).
Bundle id / package: `app.koomerce.merchant`. The app icon, Android adaptive icon,
notification icon and splash pictures are in `assets/images`, all made from the Koomerce mark in
`packages/ui/src/brand`. Expo Go shows its own icon and splash; a build shows ours.

## Code layout

- `src/app`: screens (expo-router). `(tabs)` holds Home, Orders, Products, Search, Store.
  Serial numbers: `serials`, `serial-find`, `serial/`, `serial-add/`, `purchase-orders`,
  `purchase-order/`, `receive/` and `pack/`; every scanner shares `components/serial-scan-view.tsx`.
  `scan` looks a code up and, when no product has it, puts it on one (`lib/new-code.ts`).
- `src/components`: one component per file, same rules as the web (`docs/conventions.md`).
- `src/data`: copy, with Hindi in `src/data/hi` (Store tab › Language switches it).
- `src/lib`: API client with token refresh (`api.ts`, `auth-api.ts`, `token-store.ts`),
  formatting, order status words, theme shadows.
- `src/hooks`: TanStack Query reads.

## Colours

`src/components/theme-provider.tsx` decides the look in one place: light or dark (Store tab ›
Appearance, default the phone's own) and the accent, which is the member's colour on Settings ›
Appearance in the admin (`appearance.get`). `src/lib/palette.ts` turns both into named colours.

- Classes: `bg-surface`, `text-ink`, `bg-accent` with `text-on-accent`. On a black card use
  `night-accent` with `on-night-accent`. Never write a colour in a component.
- Icons, SVG, shadows and Reanimated styles: `useTheme().colors`.
- A new colour goes in `palette.ts` (light and dark) and in the list in `tailwind.config.js`.

Tests for this: `bun run test` in `apps/merchant` (pure functions only, no phone needed).

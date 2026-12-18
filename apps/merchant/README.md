# Koomerce merchant app (Expo)

The store owner's phone app for iPhone and Android: Home, Orders (list and read-only order page),
store switcher, Store tab. Products, Search and Customers show "Coming soon" for now. Design:
Figma admin file, page "Mobile app · Merchant", frames P1 Home, P2 Orders, P3 Order, P6 Store,
P19 Log in, P20 Empty and loading.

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

```sh
bunx eas-cli login
bunx eas-cli init                      # links the project; then paste the id it prints into extra.eas.projectId in app.config.ts
bunx eas-cli build --profile preview --platform android   # an .apk to install directly
bunx eas-cli build --profile preview --platform ios       # needs the Apple account; installs via link
bunx eas-cli build --profile production --platform all    # store builds
bunx eas-cli submit --platform ios      # to TestFlight / App Store
bunx eas-cli submit --platform android  # to Play Console (first upload is by hand in the console)
```

Profiles (`eas.json`): `development` (a dev build with your own native code, run with
`bun run start:dev-client`), `preview` and `production` (both call the live admin).
Bundle id / package: `app.koomerce.merchant`. Icons and splash pictures are still Expo's
defaults; add `icon` and `splash.image` in `app.config.ts` before the first store build.

## Code layout

- `src/app`: screens (expo-router). `(tabs)` holds Home, Orders, Products, Search, Store.
- `src/components`: one component per file, same rules as the web (`docs/conventions.md`).
- `src/data`: copy, with Hindi in `src/data/hi` (Store tab › Language switches it).
- `src/lib`: API client with token refresh (`api.ts`, `auth-api.ts`, `token-store.ts`),
  formatting, order status words, theme shadows.
- `src/hooks`: TanStack Query reads.

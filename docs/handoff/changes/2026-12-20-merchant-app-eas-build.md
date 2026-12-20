# Merchant app: Android test build through Expo (EAS)

- The app is linked to the Expo project `@kuldeepsaini_2311/koomerce-merchant` (`extra.eas.projectId`).
  Expo made the Android signing key and keeps it in that account.
- `apps/merchant/scripts/pack-for-eas.ts` copies the app and only the shared files it uses into a
  folder outside the repo. That folder is what goes to Expo, so no shop code or .env file leaves.
  It pins `react-dom` to the app's React; without it the install at Expo fails (ERESOLVE).
- `eas.json`: the empty API address in the development profile is gone (EAS refuses the file with
  it), and `preview` makes an .apk that installs without a store.
- The test app signs in to the live admin. Steps are in `apps/merchant/README.md`.
- Open: new-order alerts on Android need Firebase (see 2026-12-18-merchant-app-order-alerts.md);
  iPhone needs an Apple Developer account; the stores need their own accounts and listings.

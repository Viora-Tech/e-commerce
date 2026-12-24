# Merchant app: ready for the App Store build (24 Dec 2026)

- `expo-updates` added: changes made only in the app's JavaScript go to phones as over-the-air
  updates (`eas update --channel production`), no store review. `runtimeVersion` follows the app
  version, so an update never lands on a build with different native code. Bump `version` in
  `apps/merchant/app.config.ts` and make a new build for native changes (new permission, new native
  library, icon, Expo upgrade).
- Version 1.0.0. `eas.json` profiles have channels (`preview`, `production`).
- iOS: `ITSAppUsesNonExemptEncryption: false` (skips the export question); the local-network
  exception (`NSAllowsLocalNetworking`) is left out of `production` builds.
- Settings › Privacy policy opens https://koomerce.app/privacy, which gained a "phone app" section
  (camera, photos, push token via Expo/Apple/Google, no tracking). Owner to review the wording.

Owner steps: create the app in App Store Connect (bundle id `app.koomerce.merchant`), sign in to
Apple on the first `eas build -p ios --profile production`, demo login on a test store for review.

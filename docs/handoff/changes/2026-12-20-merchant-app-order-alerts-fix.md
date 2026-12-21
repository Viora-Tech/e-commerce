# Merchant app: new-order alerts that do not arrive (20 Dec 2026)

Straight on `dev`, app only (`apps/merchant`). No API change, no migration.

## Why nothing came

- Android: the app has no Firebase file and Expo has no Firebase key, so the phone cannot get a
  push address. The app hid that ("unsupported").
- Allowing notifications later in the phone's settings changed nothing until the app was opened
  from scratch: registering ran once, at sign-in.
- The server side is right: a manual order writes `order.placed` like a shop order.

## What changed

- `use-new-orders.ts`: with the app open it looks at the newest orders every 20 seconds and finds
  new ones itself, so alerts also come in Expo Go and without Firebase. It follows Order alerts,
  Sound and Only orders above. `lib/new-orders.ts` holds the rule (tested).
- `order-banner.tsx`: the in-app banner (Figma 1366:1709), 7 seconds, a tap opens the order.
- With the app open the app plays the coin on both phones and the phone's own banner stays away.
  An order found by a push and by the check rings once (`lib/alert-state.ts`).
- Registering is tried again whenever the app comes to the front, until it works.
- Store > Order alerts says what is wrong: blocked, Expo Go, or not registered (Try again).
- `app.config.ts` uses `google-services.json` when it is there (git-ignored; `pack-for-eas.ts`
  copies it).

## Still needed for alerts with the app closed

- Android: a Firebase project with the app `app.koomerce.merchant`; put `google-services.json` in
  `apps/merchant`, upload the service-account key to Expo (FCM V1), make a new build.
- iPhone: the Apple Developer account and a build.

Not seen on a phone yet.

# New-order push alerts in the merchant app (18 Dec 2026)

Straight on `dev`. Migration `0307_mobile_push`. Not released.

When an order is placed, every signed-in phone of a store member whose role may see orders gets
a push: title **"New order #2481"**, body **"₹2,499 · Asha"** (order total in the shop currency
with `formatMoney`, then the first name from the shipping address, else the customer). It
arrives with the app closed; tapping it opens `order/[id]` (switching the app to that order's
store first if it is in another one). It plays the app's own coin sound.

## How it flows

1. `placeOrder` already writes an `order.placed` outbox row in the order's transaction.
2. The outbox relay (`packages/core/src/outbox/relay.ts`) now also queues one job on
   `{push}-mobile` (`push/mobile-queue.ts`, job id `mobile-push-<row id>`, 3 tries, backoff
   10 s) next to the browser push job. It runs after the order committed, so a push failure can
   never block or fail an order.
3. The worker (`apps/worker/src/mobile-push.ts`, always on: Expo needs no key) runs
   `deliverMobilePushJob` (`packages/core/src/push/mobile-deliver.ts`):
   - reads the order (test orders stay quiet, as in the web push), the store's active members
     whose role holds `orders.read` (the owner always), then their phones from `mobile_push`
     joined to `mobile_session`: not revoked, not expired, a token, Order alerts on, total at or
     above the phone's "Only orders above";
   - one message per token (`sound: 'order_coin.wav'`, `channelId: 'orders'`; with Sound off
     no sound and `channelId: 'orders-silent'`), `priority: 'high'`, `ttl` 6 h, `data:
     { type: 'new_order', orderId, storeId, organizationId, sound }`;
   - POSTs to `https://exp.host/--/api/v2/push/send` in batches of 100; a ticket with
     `DeviceNotRegistered` clears that token; throws (so BullMQ retries) only when nothing was
     sent and something failed.
4. The web admin's own browser push and its Account › Notifications switches are unchanged and
   separate.

## Server API (`mobileAuth.*`, Bearer only)

| Call | Input | Output |
| --- | --- | --- |
| `registerPushToken` | `{ token: 'ExponentPushToken[…]', platform: 'ios' \| 'android' }` | `{ ok }`; a token held by an older session of the same phone moves here |
| `removePushToken` | none | `{ ok }`; keeps the switches |
| `pushSettings` | none | `{ alertsOn, soundOn, minTotalPaise \| null, registered }` (defaults: on, on, null) |
| `savePushSettings` | `{ alertsOn, soundOn, minTotalPaise \| null }` | same as `pushSettings` |
| `signOut` | none | now also deletes the phone's `mobile_push` row |

A cookie (browser) session gets `FORBIDDEN` on these, like `switchStore`. DB functions live in
`packages/core/src/push/mobile-devices.ts`.

## Migration `0307_mobile_push`

Table `mobile_push`: `session_id` (PK, FK `mobile_session` on delete cascade),
`expo_push_token` (unique, nullable until the phone allows notifications), `platform`,
`alerts_on` (default true), `sound_on` (default true), `min_total_paise` (null = every order),
`created_at`, `updated_at`. Journal `when` 1798910000000 (after 0306). Additive only.

**No `store_id`, no RLS, granted to `app`**, same as `mobile_session` (0306): a phone signs in
as a person, not as a store, and one phone's switches apply to every store the member is in.
Store scoping happens before this table is read: the worker picks the store's members inside
`withStore` (RLS) and only then reads their phones. Applied to the local docker DB and checked
(`\d mobile_push`).

## App (`apps/merchant`)

- `assets/sounds/order_coin.wav`: an original 0.8 s two-tone coin chime (35 KB, 22.05 kHz
  mono), synthesised by `scripts/make-order-sound.py` (no samples, nobody else's sound; free to
  use). Listed in `app.config.ts` under the `expo-notifications` plugin's `sounds` (also
  `defaultChannel: 'orders'`, `color`).
- `src/lib/order-alerts.ts`: foreground handler (banner + list; Android lets its `orders`
  channel play the coin, iOS plays it in-app with `expo-audio` so it is never doubled), the two
  Android channels (`orders` with the coin, `orders-silent`), permission ask, Expo token and
  `registerPushToken`. Never throws.
- `src/hooks/use-order-alerts.ts` + `src/components/order-alerts.tsx` (mounted in
  `src/app/_layout.tsx`): registers on sign-in; with the app open, an order alert plays the
  coin (if Sound is on) and invalidates the `orders`, `home` and `dashboard` queries so the new
  order appears; a tap (also one that started the app) opens the order.
- Store tab: `src/components/order-alerts-card.tsx` with **Order alerts**, **Sound** and
  **Only orders above ₹**; saved per phone through `savePushSettings` (optimistic). If the phone
  blocked notifications it says so with "Open settings". Copy in `src/data/alerts.ts`, Hindi in
  `src/data/hi/alerts.ts`.

## How to try it on a phone

Expo Go is not enough: Android Expo Go gets **no remote pushes at all** (since SDK 53), and
neither Expo Go plays a custom notification sound. iOS Expo Go can show the push (default sound)
once the app has an EAS project id.

A development build (EAS) needs, once:
1. `cd apps/merchant && bunx eas init` (links an Expo project; put the printed id in
   `app.config.ts` `extra.eas.projectId`, as the README already says). Expo push tokens need it.
2. Android: a Firebase project with an Android app `app.koomerce.merchant`, its
   `google-services.json` referenced by `android.googleServicesFile` in `app.config.ts`, and
   the FCM V1 service-account key uploaded to Expo (`eas credentials` › Android › Push
   Notifications: FCM V1). Without it Android tokens fail.
3. iOS: an Apple Developer account; `eas build` creates the push key (APNs) when asked
   (or `eas credentials` › iOS › Push Notifications). A real iPhone, not the simulator.
4. `eas build --profile development --platform android|ios`, install, then
   `bun run start:dev-client` in `apps/merchant`.

Then: sign in, allow notifications, place a COD order on the storefront (not a test-mode
payment: test orders send nothing). The worker must be running locally with Redis
(`bun run dev` in apps/worker) since it sends the push. Quick check without an order: send a
push by hand to the token in `mobile_push` with Expo's push tool
(https://expo.dev/notifications), `channelId: orders`, `sound: order_coin.wav`.

## Tests

- `packages/core/src/push/mobile-deliver.test.ts` (6): who gets it (owner + staff, not a role
  without orders, not a signed-out phone), wording "₹2,499 · Asha", sound and channel;
  Order alerts off, Sound off (silent channel), Only orders above; `DeviceNotRegistered` clears
  the token; test orders send nothing; 152 phones go out as 100 + 52; Expo 503 throws for a
  retry. Fetch is faked.
- `packages/api/test/mobile-push.test.ts` (3): default and saved switches per phone; token
  register, move off an older session, remove, sign out deletes it; non-Expo token and cookie
  session refused.
- Also run, passing: core `push/deliver.test.ts`, `outbox/relay.test.ts`; api
  `mobile-auth.test.ts`. Typecheck: core (only the older `market-currency-payment.test.ts`
  errors), api, worker, merchant. `action-docs.generated.ts` regenerated.

## Left to do

- Expo push **receipts** are not read (only tickets): a token that turns `DeviceNotRegistered`
  only in the receipt stays until a later send reports it on the ticket.
- The push text is English (the server does not know the phone's language); store the phone's
  language with the token if Hindi pushes are wanted.
- Optional `EXPO_ACCESS_TOKEN` ("enhanced push security"): `deliverMobilePushJob` takes
  `accessToken`, the worker does not pass one yet.
- No device list in Account yet (from 0306).

# A phone code fills in a returning shopper's address at checkout

**19 December 2026, on `dev`.** Owner approved (Figma `YmMNC5JOimqg61sI0eFI5a`, section 1380:709).
Migration `0312_checkout_phone_code` (additive: one more `customer_otp` purpose, two `cart` columns).

## What it does

Settings → Checkout → Customer contact method → "Fill in the address with a phone code"
(`checkout.phoneCode`, off by default). With it on, a guest in India starts with the mobile number
alone, gets a code (WhatsApp first, SMS after 20 seconds when the store has an SMS app) and the right
one fills in the address and email of their newest order in this shop, as one card. "Continue without
a code" is always there and opens the ordinary form. The email and the opt-ins sit under the address.

Off, unable to send, signed in, a market or default country abroad, gift cards only, or an account
required: the checkout is exactly the old one.

## Rules that must stay

- The code only fills in the address. It signs nobody in, makes no customer and does not set
  `customer.phone_verified_at`. Purpose `checkout_address`, so it is never a sign-in code or the reverse.
- The address leaves the server only after a right code for that number, store **and cart**, or on a
  reload of that same cart within 60 minutes (`cart.phone_verified_index`, `phone_verified_at`).
- Single use, 10 minutes, 5 wrong guesses per number per hour (a new cart gives no new guesses), 20
  seconds between codes. Sends share sign-in's limits: 5 per number and 20 per IP in 10 minutes
  (`lib/phone-code-limits.ts`).
- Nothing says whether a number is known: "asked for" and "wrong" never read customers or orders.
- Orders match on the number typed on the order itself. With no order, a saved address counts only
  for a customer whose number was proven (`phoneSignInMatch`). Erased customers and drafts never match.
- The browser never stores that address or email while untouched (`keepInBrowser`); once the shopper
  corrects it, it is kept like any typed address. Changing the number drops all of it.

## Where

- `packages/core/src/checkout/phone-code.ts` (who may see what, and whether codes can be sent),
  `accounts/otp.ts` (minting and checking).
- `apps/storefront/src/lib/checkout-phone*.ts`, `use-checkout-phone.ts`;
  `components/checkout/checkout-phone-*.tsx`, `last-address.tsx`, `checkout-email-block.tsx`.
- Admin: `components/settings/checkout-phone-code-row.tsx`, API `checkoutSettings.phoneCode`.

`use-checkout-phone.ts` keeps its own `busy` flag: a `useTransition` one stays on until the courier
quote ends too.

## Try it on localhost

With `DEV_LOGIN_OTP=1` both ways count as ready and no message is sent. Ask for a code, then open
`/api/dev/otp?email=checkout:<10 digit mobile>` on the shop's own localhost address.

## Before a live shop can switch it on

- WhatsApp connected, not in test mode, and the Authentication template `login_code` approved by Meta in
  the store's template language. It is added by hand in WhatsApp Manager; our app does not submit it.
- SMS: no SMS provider app exists yet (only the development log), and India needs DLT registration.
  Until then "Send by SMS instead" never shows.

# Signed-in shoppers' checkouts show in Abandoned checkouts

A checkout is listed as abandoned only once its cart has an email or phone. That was saved only when
the shopper left the email or phone field (or pressed Pay), so a signed-in shopper, whose details are
filled in for them, was never listed if they touched nothing.

- **Now.** When a signed-in shopper opens checkout, the page saves their account's email, phone and
  name on the cart after the response is sent (`apps/storefront/src/lib/account-contact.ts`, called
  in `after()` from `checkout/page.tsx`). Buy it now uses the same page, so it is covered too.
- **Typed contact wins.** `captureCartContact(..., { onlyIfEmpty: true })` writes only while the cart
  has no email and no phone, in one statement. Reopening checkout writes nothing.
- **Not saved:** guests, prefetches, and staff using "Sign in as customer". A failed save is logged
  and checkout carries on.
- **Messages.** The rules and marketing consent are unchanged, but more checkouts now qualify for the
  "Checkout abandoned" automation: those of signed-in shoppers who agreed to marketing. The wait
  counts from opening checkout (60 minutes unless the automation says otherwise).
- **Numbers.** "Contact entered" in the checkout drop-off, and the abandoned counts on Home, go up
  from this release because these shoppers are now counted.

No migration. Checkouts opened before this release are not filled in.

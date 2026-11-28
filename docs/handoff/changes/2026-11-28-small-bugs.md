# Small bugs, 28 Nov 2026

Branch `fix/nov28-small-bugs`, based on `fix/whatsapp-setup` (8b9481359), because that branch
already changed `packages/notifications-whatsapp/src/template-specs.ts`. Merge it after (or
with) `fix/whatsapp-setup`. No migration. One commit per fix.

## 1. WhatsApp template bodies without sample data

`whatsappTemplateSpec` builds bodies from the `renderWhatsapp` copy filled with sample data. A
few messages read details their parameters do not carry, so the sample value stayed in the body
as fixed words, or left a double space once it was taken out. These now use a hand-written body
(`OWN_BODY` in `template-specs.ts`), in the sender's `{{n}}` numbering:

- `staff_weekly_report`, `staff_monthly_report`: no date range ("Net sales for the last week").
- `staff_seo_weekly`: no click, view or page numbers.
- `staff_chat_waiting`: no "0 chat(s)".
- `staff_invite`: no inviter email ("You are invited to help run {{1}}").
- `plan_bill`: no plan name or double space.
- `purchase_order`: no "USD 1,240.00" or double space.
- `welcome_coupon`: no double space where the discount was; the discount is not named.
- `order_split`: "ships in more than one parcel" instead of the sample "2 parts".

`templateParams` is unchanged for every template, so live sending and approved templates keep
working. The copy lives in `packages/notifications`, which this branch does not touch.

Test: `test/whatsapp-templates.test.ts` now checks every body for sample values (any sample
field with a digit, `@` or space, store name aside), the derived counts above, and double spaces.

## 2. MCP pages

`mcp-connected-apps.tsx` and `create-token-dialog.tsx` showed "Â·" and "â€¢"; now · and •.
No other mojibake in `apps/admin/src` (nor any `apps/*/src` or `packages/*/src`).

## 3. Privacy "Days to answer"

`customer-privacy-settings.tsx` keeps the typed text and clamps to 7 to 90 on blur and on save,
so "30" can be typed.

## 4. Shipping

- "Which courier ships" row says "Fastest" (Hindi "सबसे तेज़") for the fastest rule.
- Profile and delivery-area back links go to `/settings/shipping?open=rates` (was the dead
  `?tab=section-rates`).

## 5. Developer text

- Payments advanced: the Razorpay webhook line shows the store's real address from
  `payments.setup` (`webhookUrls.razorpay`: server worker URL plus store id), and nothing until
  it loads. No `<store id>` or browser `localhost:4100` fallback on that page.
- Drafts help no longer says "(#D57)" (English and Hindi).
- Login and step-up code screens show "the code is printed in the server log" only when
  `NODE_ENV` is `development`.

Seen, not changed: the same `localhost:4100` fallback and `<store id>` placeholder are in the
Delhivery, shared courier, Decentro and SES connect screens.

## 6. Founding offer and staff test stores

Chosen: a store whose creator is on `PLATFORM_ADMIN_EMAILS` gets the 30-day trial while the
offer is open, but no founding place (`foundingOfferAt` null). The count of the 20
(`founding_offer_taken()`) reads founding places, so it is not counted, and no migration or
SQL change is needed. Such a store pays the normal price if it ever subscribes.

- Pure rule: `signupTrial` in `packages/core/src/billing/founding-offer.ts`.
- `startSignupPlan(..., platformStaff)`, `CreateStoreInput.platformStaff`, and
  `onboarding.create` passes `isPlatformStaffEmail(session email, PLATFORM_ADMIN_EMAILS)`.
- Stores made before this keep their place; free one up by hand if a test store took it.

Tests: `founding-offer.test.ts` (pure) and `founding-offer-service.test.ts` ("a staff test
store gets the 30-day trial without using up a place", database).

## Checks run

- vitest: `packages/notifications-whatsapp` (all 4 files), `packages/core`
  `founding-offer.test.ts`, `founding-offer-service.test.ts`, `onboarding/service.test.ts`.
- typecheck: notifications-whatsapp, core, api, admin. Biome on every touched file.
- `lint:components` reports ordering errors in `shipping-page.tsx` lines 53 to 95; those lines
  are not touched here and the errors were already there.

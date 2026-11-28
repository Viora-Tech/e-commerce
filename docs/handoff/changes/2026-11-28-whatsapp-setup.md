# WhatsApp templates meet Meta's word ratio; "View setup guide" opens the app's own page

Branch `fix/whatsapp-setup` (from `origin/dev` 8bdea71cc). No migration.

## Template bodies long enough for Meta

Meta rejected `order_shipped` on live (28 Nov 2026): "Parameters words ratio exceeds limit".
`whatsappTemplateSpec` (`packages/notifications-whatsapp/src/template-specs.ts`) now adds plain
closing lines until a body has at least `3 × variables + 1` fixed words (Meta does not publish
the limit; this is the common guidance). `order_shipped` gets its own line first
(`OWN_CLOSING`); every other short body gets the shared `CLOSINGS` in turn.

- `templateParams` (the send order) is unchanged, so live sending is not affected.
- Bodies Meta already approved keep working: Submit matches an existing template by name.
- New body for `order_shipped`: "Update: {{1}} order #{{2}} has shipped. Track: {{3}}. Your
  parcel is on its way and you can follow it with the tracking link. Thank you for shopping
  with us." Resubmit it from Apps → WhatsApp → Templates (delete the rejected one in WhatsApp
  Manager first if Meta keeps the name).
- Test: `test/whatsapp-templates.test.ts` checks the ratio, and no placeholder at either end,
  for every template id.

Seen, not fixed: some bodies still fix sample-only words from the sample data (staff weekly and
monthly report dates, the SEO numbers, `owner@waimers.example` in `staff_invite`, a double space
in `welcome_coupon` and `plan_bill`, "USD 1,240.00" in `purchase_order`).

## "View setup guide" links

`apps/admin/src/lib/app-guide-url.ts` maps app ids to merchant-guide pages (`appGuideUrl`);
unknown apps open `/merchant-guide/apps/app-store`, never the docs home. Used by the app-shell
needs-setup banner, the message-app, provider and payment-gateway Connect pages, and the courier
Connect aside. Its test fails when a mapped page is missing from `apps/docs/content`.

New docs page `apps/docs/content/merchant-guide/apps/whatsapp.mdx` (in the folder's `_meta.ts`).
The WhatsApp manifest's listing `guide` (and `catalogue.generated.ts`) now point there.

# Shopper Help page (FAQ / Contact us)

- New public page `/help` (storefront `app/-s/[storeId]/help`), Figma 1435:15168 (phone frames 1442:16383, 1442:16474), with a desktop layout in the account look. Tabs are links: `/help` and `/help?tab=contact`.
- FAQ: the merchant's own questions come from the existing "FAQ" content type (Content › Content types › New content type › FAQ; type `faq`, fields question, answer, topic). Until it has active entries the page shows a starter list built in code from the shop's settings (`lib/help-faq.ts`): dispatch cutoff and days, transit days, cash on delivery on/limit, EMI app, returns on/off and window, warranty on and length, shopper cancel and change address. Nothing is written to any database.
- Contact us: WhatsApp (wa.me), Email (mailto) and Call (tel) from Settings › General contact email and phone; empty ones are hidden. No shop address.
- Search filters questions in the browser (every word); topic chips come from the entries' topics.
- Account nav has a Help link; the order page's "Need help with this order?" card ends with "Something else? Contact us".
- `page:help` added to page styles; `help` added to `STORE_ROUTE_SEGMENTS`.
- Copy in `data/help.ts`, Hindi in `data/hi/help.ts`. Tests: `lib/help-faq.test.ts`, `account-nav.test.ts`.

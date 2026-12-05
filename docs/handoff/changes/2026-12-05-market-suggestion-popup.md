# Market suggestion is a centred pop-up (5 Dec 2026)

**Owner's choice ("option A"):** the "Shopping from …?" market suggestion is now a centred modal
pop-up over a dimmed page instead of the small card under the header. Committed on `dev`.

**What the shopper sees:** the visitor country's flag (emoji from the two-letter code), "Shopping
from United States?", the old "See prices in USD …" line, a filled **Continue to United States
store ($)** button and a plain **Stay on India store (₹)** link. Close (×), Escape and a click on
the dimmed page all do what "Stay" does. Focus moves to "Continue"; the heading labels the dialog.
Width at most 26rem. A short fade and scale, none with reduced motion.

**Labels:** "{country name} store", because the market route (`StoreMarketRoute`) carries no short
market name. Country names come from `Intl.DisplayNames` and currency symbols from
`Intl.NumberFormat` (`narrowSymbol`) in the page's language. If the browser cannot name one, the
code is shown instead.

**Where:**

- React pages: `apps/storefront/src/components/markets/market-suggestion.tsx` (native `<dialog>`
  with `showModal()`, like `notify-me-popup.tsx` and the cart drawer).
- Plain-HTML theme pages (live waimers.in): the `market` module in
  `apps/storefront/src/lib/plain-html/banner-modules.ts` (`MARKET_CSS`, the same `<dialog>`). Its
  words come as templates (`{country}`, `{store}`, `{symbol}`, `{currency}`) from `islands.ts`.
  The templates are in the page's language: `render.ts` now passes `locale`.
- Helpers: `apps/storefront/src/lib/market-labels.ts` (`flagEmoji`, `regionName`,
  `currencySymbol`, `marketSuggestionCopy`).
- Copy: `apps/storefront/src/data/markets.ts`, with the new Hindi overlay in `data/hi/markets.ts`.

**Unchanged:** when it shows (`lib/market-suggestion.ts`): never on checkout or account pages, never
to bots, never once the `wc_market` cookie exists, and asked for after the page loads.

**Tests:** `market-labels.test.ts` (new). `plain-html/banner-modules.test.ts` now runs the market
module against a small fake DOM: dialog, flag, labels, focus, Escape and backdrop click.

**Preview:** `http://localhost:3100/?visitor_country=US`. This works only outside production and
needs an enabled market for US.

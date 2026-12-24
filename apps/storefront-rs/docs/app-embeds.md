# App embeds on plain HTML pages (design note, 24 Dec 2026)

Status: recommendation 1 is built (24 Dec, `docs/handoff/changes/2026-12-24-app-embed-page-kinds.md`):
each embed states `drawsOn`, and Next and Rust skip with `app-embed` only when an embed that is on
draws on the page's kind. Of recommendations 2, the **Reviews tab is built** (24 Dec,
`plain-html/reviews-tab.ts` + `embeds.ts`, `src/pages/render/reviews_tab.rs`): the page draws it
with no script (a popover), and embeds marked `plain` in `generated/app-embeds.json` never cause a
skip. Loyalty and the reviews carousel slot are still open (`docs/pages-progress.md`; note that
Loyalty's product line and cart box default on, so its island must also place the points box in
the theme's cart drawer, which is on every page).

## The problem

Next's plain route (`apps/storefront/src/lib/plain-html/render.ts`) hands a page back to React
(`x-plain-skip-reason: app-embed`) as soon as **any** app embed is on in the live theme
(`resolveAppEmbeds(...).some((e) => e.enabled)`). Rust copies that rule (`APP_EMBEDS` in
`src/pages/render/mod.rs`).

Waimers has the Quantity breaks app installed, and its embed is **on by default**
(`enabledByDefault: true`). So Waimers is never served plain, by Next or by Rust, even on pages
where that embed draws nothing.

## What the React page draws for each built-in embed

Embeds come from installed apps (`appEmbedSourcesForStore`). On an imported Liquid theme, the
layout draws them once per page, after the theme's footer (`<AppEmbeds>` in
`app/-s/[storeId]/layout.tsx`, `components/theme/app-embeds.tsx`). `appEmbedData` loads any store
data an embed needs first.

| Embed | On by default | What `render` draws site-wide | What else reads it |
|---|---|---|---|
| `quantity-breaks/Offer` | yes | **nothing** (`render: () => null`) | the product page's tier cards above Add to cart (`breaksPlacement`, React `MainProduct`) |
| `emi-pay-later/Offers` | no | **nothing** (`render: () => null`) | the EMI card under the price on our product page and the "or ₹X/month" line on our React product cards (`emiPlacement`, `EmiTileProvider`) |
| `loyalty/Widget` | no | the Rewards launcher button and its panel (`LoyaltyLauncher`, `@commerce/blocks` loyalty, about 2,400 lines of React with the panel); data: store name, brand colour, signed-in flag | points under card prices on imported themes (`priceSelector`) |
| `reviews/FloatingTab` | no | a side tab that opens a panel of the latest reviews (`ReviewsFloatingTab`, 117 lines); data: up to N published reviews (`storeWidgetReviews`) | nothing |

App **blocks** are a separate skip (`app-block`): an imported theme's Shopify app block (Judge.me
in a product tab) becomes a slot (`data-commerce-app-block`), and React portals our widget into
it (`LiquidAppBlock`, `LiquidReviewsCarousel`). That one needs the same island treatment as the
embeds below.

The editor's page CSS (`page-styles/request-sheet.ts`) also adds each embed's Tailwind unit, but
a plain page carries no global stylesheet, so that does not matter here.

## Finding

On the pages the plain path draws today (home and `/pages/<handle>`, only when every section is
the theme's own), **Quantity breaks and EMI offers draw nothing**: their `render` returns null,
and the things they configure (product-page cards, React product cards) cannot be on an
all-Liquid home or content page. Skipping for them changes nothing a shopper sees; it only sends
the page to the slower React path.

Only Loyalty and the Reviews tab put something on the page.

## Recommendations

### 1. Skip only for embeds that draw (done 24 Dec)

Change the rule from "any embed on" to "any embed on **that draws on this page**". Give each
`AppEmbedDefinition` a flag (for example `drawsOnPage: false` for Quantity breaks and EMI
offers, or derive it from a `placement: 'product-page'` field), and in `renderPlainPage`:

```ts
if (resolveAppEmbeds(embeds, theme.appEmbeds).some((e) => e.enabled && e.embed.drawsOnPage !== false))
  return skip('app-embed')
```

Rust mirrors it with a third column in `APP_EMBEDS`. Then Waimers' home and content pages can go
out plain if their templates are all Liquid (locally the home template still has our own
`ImageBanner`, so only `/pages/*` would; live may differ).

- Effort: half a day for both sides, plus a whole-document check (`tools/page_parity/whole.py`
  with the embed left on).
- Risks: (a) when the plain path later draws product or collection pages, Quantity breaks and
  EMI **do** matter there; the flag must say "not on home/content pages", not "never", or the
  check must look at the page kind. (b) A new app whose embed draws must not forget the flag:
  default it to "draws", so forgetting it only costs speed, never a missing widget.

### 2. Loyalty and the Reviews tab as islands (bigger)

The same pattern as the Inbox chat, which is already ported (`chat-launcher.ts` +
`chat-module.ts` in Next, `src/pages/render/islands.rs` in Rust):

- **Reviews tab**: the server draws the tab button and the panel's HTML from the reviews it
  already loads (`appEmbedData`), in a small scoped stylesheet (the page has only the theme's
  CSS); a tiny module opens and closes it. No React needed. Effort: 1 to 2 days per side
  including parity cases. Risk: matching the React look without Tailwind (same work the chat
  button needed).
- **Loyalty**: the server draws only the launcher button (fixed position, label, colours from the
  embed settings); the module opens the panel in a frame like the chat card (`/inbox/frame`), so
  the 2,400-line React panel is loaded only when a shopper taps it. The points-under-prices
  feature (`priceSelector`) needs its own small module that reads `/api/loyalty/state`. Effort: 3
  to 5 days per side (a frame route for the panel, the module, parity). Risks: the daily-visit
  call and the signed-in state must behave the same; the frame must keep the panel's sign-in and
  referral flows working.
- **App block slots** (reviews carousel): the server would render the widget HTML into the slot;
  the carousel needs a module for paging. Effort about 2 days per side.

Each of these is new Next code first (Next is the reference), then a Rust port checked by
`whole.py`. Order by value: 1 (unlocks Waimers' content pages now), then the Reviews tab, then
Loyalty.

### What not to do

- Do not let Rust draw a page Next would hand back: the two must stay in step, or a shopper sees
  a different page depending on which server answered.
- Do not inline the React widgets' JS into plain pages: that brings back the runtime the plain
  path exists to avoid.

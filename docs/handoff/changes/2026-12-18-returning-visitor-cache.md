# Returning visitors get Cloudflare's cached pages (18 Dec 2026)

No migration. Owner approved the code change and the Cloudflare rule change on 17 Dec.

## What was wrong (checked on www.waimers.in, 18 Dec)

A new visitor gets the cached copy (`cf-cache-status: HIT`). The visit beacon after that first
page (`/api/beacon`) sets `wc_vid` (visitor id), `wc_ses` (session) and `wc_attr` (landing).
From then on every page skipped the cache, twice over:

1. **Cloudflare**: the live "Store pages" rule has `and not http.cookie contains "wc_"`, so any
   cookie starting `wc_` makes the request `DYNAMIC`. Probed with curl on a cached URL: no
   cookie → HIT; `wc_vid`, `wc_ses`, `theme`, `recently_viewed` → DYNAMIC; `_ga`, `cart` → HIT.
2. **Origin**: `lib/edge-cache.ts` treated every `wc_*` cookie except `wc_ref` as personal, so a
   miss for such a visitor came back `private, no-store` and was never stored either.

## What changed in code

- `lib/edge-cache.ts` now has two explicit lists:
  - `EDGE_BYPASS_COOKIES`: cookies whose value changes a catalogue page's HTML: `wc_cart`,
    `wc_cart_preview`, `wc_customer`, `wc_staff_as`, `wc_market`, `wc_consent`, `wc_access`,
    `wc_theme_preview`, `wc_rerender`, `wc_plain`, `wc_hono`, `wc_portal_theme`, `wc_ab`,
    `theme`, `recently_viewed`. Pages for these stay private (as before).
  - `NEUTRAL_COOKIES`: analytics, attribution, referral, chat, checkout and sign-in-step cookies
    (`wc_vid`, `wc_ses`, `wc_attr`, `wc_mk`, `wc_lk`, `wc_ad_click`, `wc_px_atc`,
    `wc_px_purchases`, `wc_ref`, `wc_lref`, `wc_chat`, `wc_checkout`, `wc_ckd`, `wc_buy_now`,
    `wc_ov`, `wc_login_b`, `wc_oauth`, `wc_link`, `wc_pk`, `wc_tc`, `wc_1tap`). They no longer
    stop a page from being shared.
  - Any other `wc_*` cookie stays private. `edge-cache.test.ts` scans the storefront source for
    every `'wc_...'` name and fails if one is in neither list, so a new cookie has to be sorted
    (and, if it goes in the bypass list, added to Cloudflare's rule too).
- **A/B tests no longer hang on `wc_vid`.** Before, GrowthBook experiments and A/B rollouts drew a
  variant for anyone with `wc_vid`, which is why that cookie had to skip the cache. Now they need a
  new marker cookie `wc_ab=1` as well (`visitor-cookie.ts` `AB_COOKIE`, `testVisitorId`). The
  beacon sets it (`lib/ab-marker.ts`, renewed for a day each time) while the store runs an A/B
  rollout or has GrowthBook set up and the shopper allowed analytics, and removes it otherwise.
  Saying no to analytics removes it too (`privacy-actions.ts`). Without `wc_ab` every page is the
  Control, the same as the cookieless copy. Timing stays the same as before: the first page is the
  Control and the arm starts from the page after the beacon. `wc_ab` is in the bypass list.
- Docs: developer docs "Storefront performance", "Performance and caching" and "Deployment" show
  the new rule.

Not changed (still skip the cache, because the server draws them into the HTML): the cart count
and the theme's `cart` object (`wc_cart`), sign-in (`wc_customer`), the saved market on plain URLs
(`wc_market`, see 2026-12-15-market-pages-edge-cache.md), the consent answer (`wc_consent`), light
or dark (`theme`) and the server-drawn Recently viewed row (`recently_viewed`, set by
`record-view.tsx` on product pages). The next step for more hits would be moving the Recently
viewed row and the cart count to the browser.

## Cloudflare rule change (do this AFTER the release with this commit is live)

Order matters: with the old storefront still live, a returning visitor's miss is not stored, and a
visitor in an A/B rollout would be shown the Control.

1. Cloudflare dashboard → zone **koomerce.app** → Caching → Cache Rules → **Store pages** → Edit.
2. In the expression, **remove** this one line:
   `and not http.cookie contains "wc_"`
3. In its place **add** these lines (keep the `theme=` and `recently_viewed=` lines that are
   already there, and keep every path line as it is):

   ```text
   and not http.cookie contains "wc_cart="
   and not http.cookie contains "wc_cart_preview="
   and not http.cookie contains "wc_customer="
   and not http.cookie contains "wc_staff_as="
   and not http.cookie contains "wc_market="
   and not http.cookie contains "wc_consent="
   and not http.cookie contains "wc_access="
   and not http.cookie contains "wc_theme_preview="
   and not http.cookie contains "wc_rerender="
   and not http.cookie contains "wc_plain="
   and not http.cookie contains "wc_hono="
   and not http.cookie contains "wc_portal_theme="
   and not http.cookie contains "wc_ab="
   ```

   The whole expression afterwards:

   ```text
   (http.request.method eq "GET"
     and not http.cookie contains "wc_cart="
     and not http.cookie contains "wc_cart_preview="
     and not http.cookie contains "wc_customer="
     and not http.cookie contains "wc_staff_as="
     and not http.cookie contains "wc_market="
     and not http.cookie contains "wc_consent="
     and not http.cookie contains "wc_access="
     and not http.cookie contains "wc_theme_preview="
     and not http.cookie contains "wc_rerender="
     and not http.cookie contains "wc_plain="
     and not http.cookie contains "wc_hono="
     and not http.cookie contains "wc_portal_theme="
     and not http.cookie contains "wc_ab="
     and not http.cookie contains "theme="
     and not http.cookie contains "recently_viewed="
     and not starts_with(http.request.uri.path, "/checkout")
     and not starts_with(http.request.uri.path, "/cart")
     and not starts_with(http.request.uri.path, "/account")
     and not starts_with(http.request.uri.path, "/api/")
     and not starts_with(http.request.uri.path, "/theme-actions/"))
   ```

4. Leave the "Then" settings as they are (Eligible for cache, Edge TTL from the cache-control
   header, Browser TTL respect origin). Save. Nothing needs purging.
5. Check with curl (PowerShell's `Invoke-WebRequest -Headers @{Cookie=...}` drops the cookie, so
   use curl). Load a page once without cookies, then:
   - `curl -sI -H "Cookie: wc_vid=0b6f6a4e-2d1c-4c8a-9a51-3f1f3c1f2e10; wc_ses=1" https://www.waimers.in/collections/all`
     → `cf-cache-status: HIT`
   - `curl -sI -H "Cookie: wc_cart=x" https://www.waimers.in/collections/all` → `DYNAMIC`
   - same with `wc_customer=x`, `wc_consent=x` and `theme=dark` → `DYNAMIC`

**Rule for later:** a name added to `EDGE_BYPASS_COOKIES` must be added to this rule the same day,
or Cloudflare will serve its visitors the shared copy.

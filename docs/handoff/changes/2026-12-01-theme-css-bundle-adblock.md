# Theme CSS bundle: no file names in the URL (ad blockers broke the page)

Owner, 1 Dec 2026: on some devices (Brave, Chrome with an ad-block extension) www.waimers.in drew
every section under the header unstyled.

Cause: the joined theme stylesheet (`/theme-assets/<theme>/~bundle.css?f=a.css,b.css,...`,
2026-11-27-storefront-speed.md) listed its files in the URL, including
`section-cookie-banner.css`, `section-signup-popup.css`, `section-newsletter.css` and
`section-social-wall.css`. Block lists (EasyList cookie/annoyances, Brave Shields, uBlock,
AdGuard) block URLs holding those words, so the whole bundle was dropped.

Now the link carries the list as a base64url token: `~bundle.css?b=<token>&v=<hash>`
(`encodeBundleFiles` / `decodeBundleFiles` in `apps/storefront/src/lib/theme-css.ts`). The
theme-assets route still answers the old `?f=` form, so pages cached before the release keep
their styles. Tests: `apps/storefront/src/lib/theme-css.test.ts`.

A theme stylesheet linked on its own (a run of one, e.g. `section-cookie-banner.css`) is still
named in its URL and may be blocked; that only hides what the blocker meant to hide.

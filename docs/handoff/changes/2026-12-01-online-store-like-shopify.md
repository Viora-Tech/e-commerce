# Online Store pages look like Shopify's (1 Dec 2026)

Each page under Sales channels › Online Store (and Blog posts and Menus, which Shopify keeps
under Content) compared side by side with Shopify's (Cairn & Trail store) and matched, keeping
our separate cards with gaps. Shared pieces reused from Markets: `markets-top-bar.tsx` (slim
bar), `markets-section.tsx` (heading above the box), `markets-detail-columns.tsx`.

## Themes (/online-store/themes)

- Slim "Online Store" bar with Preview store (opens the storefront). The big title, summary line
  and Public / Password chip are gone; while a password is on, Shopify's yellow "Store access is
  restricted" banner shows with Manage access (`online-store/store-access-banner.tsx`).
- One centred 50rem column in Shopify's order: the live theme, the "Schedule changes to your
  online store" card with Try Rollouts (`rollouts-promo-card.tsx`, a small timeline drawn with
  tokens), Draft themes (Import ▾ → Upload zip file, + New), Discover themes.
- Live theme card: the store's address as the title, "theme name · Last saved …" under it,
  Edit theme and ⋯. Draft rows: picture, name, Last saved, Publish, Edit theme, ⋯.
- ⋯ in Shopify's order: Preview, Rename | Duplicate, Edit code, Download theme settings |
  Version history, Delete. Customize moved out of the menu (Edit theme button).
- Discover themes (`discover-themes.tsx`): each preset drawn big in its own colours, type and
  corners, "Free preset", Add (creates it as a draft theme); the last tile is Shopify's "Explore
  more themes", here Bring your Shopify theme → Upload theme zip.
- Kept below: Web performance and Section packs. `add-theme-menu.tsx` replaced by
  `import-theme-menu.tsx`; New opens the existing Add theme dialog (preset or from scratch).

## Pages (/online-store/pages, /online-store/pages/[id], /online-store/pages/new)

- List: slim "Pages" bar with Add page, the restricted banner, ResourceTable with checkboxes and
  Shopify's bulk bar (Make visible, Hide, Delete pages; the home page is never deleted).
  Columns Title, Visibility (Visible / Hidden), Content (the start of the page's text), Updated
  (date and time, newest first); Template hidden until shown in the columns menu.
- API: `pages.list` also returns each page's `body` (`services/page-bodies.ts`, additive; the
  admin turns it into the one-line excerpt). No migration.
- Page: slim "‹ Pages" bar with Duplicate (a hidden copy, opened at once), View (live pages),
  More actions ▾ (Delete page) and previous / next page arrows (list order). The title sits over
  the form; one card with Title and Content; "Search engine listing" heading with a pencil over
  a Google-style preview (store name, address, title, description); the pencil opens Page title,
  Meta description (with "n of max characters used") and URL handle (pages/ prefix). Side:
  Visibility (Visible "As of <date>" / Hidden) and Template (pencil = Edit content in Customize).
- Add page is now Shopify's full form (`pages/new`), starting Hidden; Save creates the page and
  opens it. The old Add page dialog (`create-page-dialog.tsx`) is gone.

## Preferences (/online-store/preferences)

- Slim "‹ Online Store / Preferences" bar; one centred column in Shopify's order: Store access
  (Private mode switch in Shopify's inner box, password and "Message to your visitors" under it),
  Social sharing image and SEO in one card (share tile: picture, then the address, title and
  store name; Home page title and Meta description beside it; our search engine and AI crawler
  switches in the inner box where Shopify has hreflang), Spam protection, then a Save button.
- Below a rule, our own settings with headings above their cards
  (`preferences-section.tsx`): Storefront speed, Faster product pages (owner), Product feeds,
  Site verification, Cookie consent, Analytics and marketing (`preferences-tracking.tsx`), More
  storefront settings. The side previews (`preferences-previews.tsx`) are gone; the share tile
  replaces them.

## Blog posts and Menus (/content/blog-posts, /content/menus)

- Both: slim bar instead of the big title and summary. Blog posts: Manage blogs, Create blog post
  (N still works); Shopify's empty state words. Menus: Header and footer, URL redirects, Create
  menu; columns Menu and Menu items (top-level titles, `navigation.list` adds `topItems`), our
  Used in kept, Status hidden until shown, sorted by name.

## Left different, and why

- Theme editor canvas, theme cards' Update (Shopify theme versions), Duplicate in Canvas, Edit
  default theme content, Connect from GitHub: no counterpart here.
- The live theme keeps our desktop + phone stage with the name line under it (Shopify lays the
  text over a screenshot).
- Preferences: Automatic redirection, hreflang, hCaptcha switches, Crawler access and Trusted
  domains are Shopify features we do not have; our spam protection is always on, so it is a line.
- Page: no View activity (pages do not write the store activity log yet) and no scheduled
  visibility date (the pencil beside "As of").
- Sidebar still lists Themes, Pages, Preferences, SEO under "Online store" (navigation.ts is
  shared with other work today).

Checks: `tsc --noEmit` for apps/admin and packages/api; vitest themes-library, theme-actions-menu,
pages-list-skeleton, content-skeletons, lib/i18n; biome on the changed files. Not run:
`packages/api/test/pages.test.ts` (needs the test database).

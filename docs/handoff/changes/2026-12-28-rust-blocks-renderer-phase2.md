# Rust Blocks renderer, phase 2: the whole collection page (28 Dec 2026)

## What changed
- `apps/storefront-rs/src/pages/render/mod.rs`: a Blocks theme no longer leaves early. It goes
  through the normal page path: the imported shell, the Liquid sections in its groups, the island
  apps and `Document`. Its top-level blocks are drawn by `blocks::draw` into the `own_html` slots.
  Collection pages only. The embed check is unchanged: Quantity breaks and EMI with cards off
  already draw nothing on listings (a new test, `waimers_embeds_keep_collection_pages`).
- `render/document.rs`: `BlocksParts`. These leave out the compat CSS, link the page stylesheet,
  add `blocksShellCss`, the `emiRootAttrs` on `<html>` and the blocks' scripts after the footer
  (with the nonce). They also write React's share tags: no `og:site_name`, the share title
  without the store name, `twitter:image:alt`, and a large card only for the collection's picture.
- `render/own/collection.rs`: `graph` (`collectionGraph`) and `lead_titles` are pulled out to be
  shared. `description` is made `pub(crate)`.
- `blocks/browse.rs`: `Loaded.seo` (React's `generateMetadata`, description from the rich text
  as well); `script_body`.
- `blocks/chrome.rs`: what the groups read (store name, cart count, theme, headers, year) and the
  header and footer data loaders.
- Header: `header.rs`, `header_menu.rs`, `header_kit.rs`, `header_icons.rs`, `header_script.rs`,
  `header_tests.rs`.
- Footer: `footer.rs`, `footer_leaves.rs`, `footer_popup.rs`, `kit_section.rs`, `scheme.rs`,
  `footer_glyphs.json`. BlocksGroup colour schemes now paint.
- `tools/page_parity/own_pages.py`: `--whole` and `--waimers-embeds`.

## Checks
- `cargo test pages::render`: 94 passed.
- `own_pages.py --blocks --whole --waimers-embeds`: 12/12 equal, 2/2 hand-backs, DB restored exactly.
- Headless Chrome (Playwright, installed Chrome; document from Rust, assets from Next): filter
  drawer opens, a filter tick goes to the filtered address, the sort menu opens and goes, the
  search panel opens with focus, the dropdown opens, the sort menu closes on an outside click.
  No console errors.

## Known gaps
- Stylesheet: Rust links the whole current page sheet (`/api/page-styles/now/all.css`, cached
  60 s), not Next's per-page sheet. A per-page address needs the build's page-styles data
  exported to the Rust image.
- Ids from `useId` differ in text (Rust writes ids from block ids). The newsletter forms post to
  `/theme-actions/newsletter`, which reads only the email, not the topic ticks.
- The header script's prices use a fixed rupee format (`₹` + en-IN).
- The local database has no `new-nav-1` menu and no policy pages, so the menu bar, phone menus
  and policies row were proven against React with fake loaders (scratchpad `gen_refs.tsx`), not
  on a page. They have not been clicked in a browser.
- The consent banner is the plain page's own, not the CookieBanner section's look.

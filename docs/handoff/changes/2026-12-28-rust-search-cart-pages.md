# Rust draws the search page and the empty cart (28 Dec, nothing live)

Rust only: Next has no plain HTML version of `/search` or `/cart`, so these are ports of the
React pages' server HTML. Nothing changes for shoppers (`STOREFRONT_RS_PAGES` sends only the
kinds it names, and these are not named anywhere).

- `/search` (`apps/storefront-rs/src/pages/render/own/search.rs`): drawn with no words, when
  nothing is found, and when filters or the page leave no product (filters, chips, sort menu and
  pages through `own/collection.rs` `browse_html`, words kept in every link and form). The search
  sorts and page are read as Next reads them. The Search & discovery count (after a yes to
  analytics) and the Pixels app's Search event come from a small script. A page with products
  hands back `own:MainSearch:cards` (our own `ProductCard` has no plain writer yet); `?view=`,
  a market with its own prices and a search engine app hand back too.
- `/cart` (`own/cart.rs`): the empty cart is drawn; an open cart with lines hands back
  `own:MainCart:lines`.
- `/pages/wishlist` and `/wishlist` hand back `own:wishlist` (the list is built in the browser).
- The Quantity breaks and EMI embeds no longer send search and cart pages back: Rust only draws
  them without product cards or cart lines, where those embeds show nothing.
- Check: `python apps/storefront-rs/tools/page_parity/own_pages.py --out <dir>` (Next on 3100,
  Rust on 4620): main section against React's in a canonical form, 14/14 equal, 5/5 expected
  hand-backs, with the breaks embed on and off. Collection pages after the shared-writer change:
  whole.py byte-equal on 9 URLs, home and `/pages/home` equal.

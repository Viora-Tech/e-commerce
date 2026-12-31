# Rust draws the Help page on a Blocks theme (31 Dec 2026)

Branch `feat/rust-system-pages`, on top of `feat/rust-more-pages` (it builds on that branch's
`rustPageKind` and its Blocks policy wiring, so merge it after that one). Off until listed:
`STOREFRONT_RS_PAGES` must name `help`.

## What changed

- `apps/storefront-rs/src/pages/render/help.rs`: `/help` (FAQ and Contact us tabs in the
  account's look) on a Blocks theme, byte-equal with React's `HelpPage` on 14 cases
  (`testdata/blocks_help_cases.json`, made by `tools/page_parity/gen_blocks_help.tsx`, which
  awaits the real page and its `AccountFrame` with the data given). One case is the inputs read
  off www.waimers.in/help: React's output for them equals the live page's main byte for byte.
  Rust reads what
  `loadHelpPage` and `storeCheckoutLook` read: contact email and phone, the "FAQ" content
  entries, and for the starter questions the shipping policy, COD limit, return policy, warranty,
  self-service switches and whether EMI shows to shoppers (`emi::offered_to_buyers`).
- `help_script.js`: what React makes live on the FAQ tab (topic chips, search, clear button,
  the read-out count, `open` only where React's prop changes). The page HTML itself is unchanged.
- Hands back to Next (`x-plain-skip-reason`): `help:liquid` (imported theme: no Tailwind sheet
  for the page's classes on Rust's Liquid pages), `help:hi` (Hindi words not ported),
  `help:branding` / `help:theme-colour` / `help:returns` / `help:cod` / `help:emi` (a stored
  value the TS schema would refuse or Rust is unsure of).
- `/pages/rewards` is our own route (Loyalty landing page), never a theme page: added to
  `OWN_PAGES` in `plain-html/route.ts` and Rust's `routes.rs`; Rust answers `own:rewards`. Before,
  the plain path tried it as a content page (live answered `x-plain-skip-reason: not-found`), and a
  content page with the handle `rewards` would have been drawn instead of the landing page.
- Proxy: `rustPageKind('/help') === 'help'`.

## Pages checked and left on Next

- `/wishlist` (308 to `/pages/wishlist`) and `/pages/wishlist`: Rust already hands both back
  (`own:wishlist`); the grid is filled in the browser from saved handles.
- `/pages/rewards`: client component with the signed-in member's balance.
- `/track-order`, `/returns`: forms on React server actions (`useActionState`), signed-in views.
- `/cod/<token>`, `/newsletter/confirm/<token>`, `/unsubscribe/<token>`, `/reviews/unsubscribe`:
  their buttons are server-action forms with encrypted bound arguments Rust cannot write.

## Known differences

- Head: title, description, canonical, Open Graph and Twitter tags come from Rust's Blocks head
  (`Help | Shop`, share title `Help`, the store's share pictures), as for the other Blocks pages;
  only the page's `<main>` is checked byte for byte.
- A stored `preferences.checkout` or `store.returns` that fails the TS schema somewhere Rust does
  not read makes Next use every default; Rust only checks the fields it reads.

## Tests (run 31 Dec)

- `cargo test --bin storefront-rs -- pages::`: 173 passed, 0 failed, 1 ignored (includes
  `render::help::tests::*` and `routes::tests::paths`).
- `route.test.ts` (storefront-rs and plain-html): 38 passed under `bun test` in a scratch copy
  (Bun's vitest-compatible runner); not yet under vitest itself (the wt-spa vitest copy was locked
  by another helper the whole time).
- `help_script.js`: checked in happy-dom on the live-waimers case (typing, no match, clear, topic
  chips, `open` restored); not in a real browser yet.

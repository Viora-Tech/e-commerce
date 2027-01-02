# Product card button: text stays readable on hover (desktop)

**What:** On a computer, hovering the product card button ("Choose options", "Preorder", "Sold out")
turned its text almost black on the purple button. Now the text stays the button's text colour
(white on Waimers) while the button lightens.

**Cause:** `BOXED.button` in `packages/blocks/src/components/blocks-theme/blocks-card-styles.ts`
has a phone/tablet hover (`hover:bg-(--foreground)! hover:text-(--background)!`). The desktop look
(`[@media(hover:hover)_and_(min-width:64rem)]:...`) set the button colour, the text colour and a
hover background, but no hover text colour. `.x:hover` outranks the desktop text class, so the
phone hover text (dark) won on desktop.

**Fix:** add `[@media(hover:hover)_and_(min-width:64rem)]:hover:text-(--button-foreground,var(--primary-foreground))!`.
The same class string is copied in `apps/storefront-rs/src/pages/render/blocks/card.rs` (`BUTTON`)
and its React-parity test files under `testdata/`; all updated.

**Checks:** `cargo test --bin storefront-rs pages::render::blocks`: 96 passed, 0 failed.

**Not changed:** the phone hover (white button, dark text) and the desktop hover border.

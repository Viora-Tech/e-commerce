# Cart drawer: Suggestion rules for automatic upsells (9 Dec 2026)

Committed straight to `dev`, not pushed.

## What changed

- **Config** (`packages/core/src/cart-upsell/schemas.ts`): `upsells.rules`, up to 12 rules, each
  `{ id, triggerCollectionId (nullable while choosing), targetCollectionIds (0 to 3) }`, default
  `[]`. Stored in the Cart app's existing config JSON; no migration. A rule with no trigger or no
  targets never fires.
- **Pure helpers** (`packages/core/src/cart-upsell/suggestion-rules.ts`, exported from
  `@commerce/core/cart-upsell`): `ruleTargetCollections` (fired rules' targets in rule order),
  `orderRuleCandidates` (collection by collection, skips cart products and repeats, capped) and
  `starterRules` (matches collection titles: skate, grip, glass, mousepad/pad, mice/mouse; first
  match wins, so "Mouse skates" is skates).
- **Candidate order** (`view.ts`, `upsellCandidates`): product's complementary + related picks,
  then the rules' collections (new `ruleCandidates`, one target collection read at a time, stops
  at `MAX_CANDIDATES`, never a cart product), then the same-collection fallback, then the empty
  cart's newest products. No rules saved: identical to before. Draft preview path untouched.
- **Admin** (Cart editor, Upsells, Automatic mode): new "Suggestion rules" card
  (`upsell-rules-card.tsx`, `upsell-rule-row.tsx`) under the mode switch. Each rule reads "When
  the cart has a product from [collection] / Suggest products from [collection] / Then from
  [collection]", with Add another collection (up to 3), remove buttons and Add rule (up to 12).
  Empty state: a dashed box with "No rules yet", what happens without rules, **Add starter
  rules** (fills Mice -> Skates, Grips, Mousepads; Glass pads and Mousepads -> Mice, Skates;
  Skates -> Grips, Skates from matching collections only) and Add rule. Collections use the
  shadcn Select (`SelectInput`). Copy in `data/cart-upsell-extras.ts` (`suggestionRules`) with
  Hindi.

## Checks run

- `packages/core`: vitest `suggestion-rules.test.ts` (new), `rewards.test.ts`, `versions.test.ts`.
- `apps/admin`: vitest `src/lib/i18n.test.ts`; typecheck of `apps/admin`.
- `packages/core` typecheck: only the existing `payments/market-currency-payment.test.ts` errors
  (not touched here).
- biome on touched files; `bun run lint:components` shows nothing in touched files.

## Not checked

- No browser check of the card or of a live drawer (no dev server on this machine run). Owner to
  check on localhost: Cart app editor, Upsells, Automatic, then a cart with a mouse.

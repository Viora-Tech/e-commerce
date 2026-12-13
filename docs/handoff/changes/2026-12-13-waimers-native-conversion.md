# Waimers native conversion: tokens, colour schemes and the draft theme

**Why.** The owner wants Waimers' imported Shopify (Liquid) theme turned into native Puck sections
built the Blocks theme's way: every section a "section is a Group" wrapper with nested groups and
small blocks. The work happens in a new unpublished theme, "Waimers native (draft)"; the live
theme is only read. The plan and the per-section trees are in the audit reported on 13 Dec
(inventory: all 70 sections of the live theme render through Liquid; the 36 Zero Drift sections
exist in code but are fixed layouts and are not placed in the live theme).

## Piece 1: Waimers tokens and colour schemes

- **Blocks tokens on colour schemes.** `BlocksTokensSchema` has `useSchemes` (default false, so
  every saved Blocks theme reads as before). With it on, `blocksTokenVars` sets the Blocks colour
  variables from the scheme variables (`SCHEME_BRIDGE_VARS`: `--background: var(--color-bg)`,
  `--primary: var(--color-brand)` …), and `themeToCss` repeats them inside every `.color-<id>`
  rule, so a group or block paints with the scheme of the section it sits in.
- **Waimers preset** (`packages/core/src/theme/waimers-blocks.ts`): `WAIMERS_BLOCKS_TOKENS`
  (Archivo headings, Figtree body, 8px corners, 1px borders, colours from the schemes) and
  `WAIMERS_SCHEMES` (White, Night, Charcoal, Purple, Mist from `defaultTheme`).
- **Section colour scheme** (`packages/blocks/src/components/blocks-kit/scheme.ts`): `schemeBox`
  gives a section box the `.color-<id>` class plus the same bridge inline, which also works inside
  the imported theme's shell (its own css-variables set `--color-*` per scheme); `schemeField` is
  the "Colour scheme" select. Copy in `packages/blocks/src/data/blocks-kit.ts`. A test keeps the
  blocks copy of the bridge equal to core's.
- **Draft theme** (`scripts/waimers-native/seed-draft.ts`, local database only, refuses any
  other host, dry run unless `--apply`): duplicates the live theme (templates and imported files,
  so every Liquid section still draws), names it "Waimers native (draft)", sets the Waimers tokens
  and turns on the Zero Drift and Blocks packs for it. Local id `01a2706d-ffda-76f0-b140-24a9df79333e`.

Tests: core `src/theme/waimers-blocks.test.ts` (5), blocks `test/blocks-kit-scheme.test.ts` (4);
core `blocks-theme.test.ts` still passes.

## Piece 2: screenshot diff

`scripts/waimers-native/shot-diff.ts` shoots the live theme and the draft (through a signed
theme-preview token, the Preview button's grant) on the local storefront, desktop (1440 wide) and
phone (390 wide), full page or one section (`--live-sel` / `--draft-sel`), and diffs them in a
canvas (no image library): share of differing pixels plus a red diff picture per page. It stills
the page first (no animations, videos on frame 0, lazy images loaded), removes the preview bar
and, unless `--keep-fixed`, everything pinned to the window (popups, launchers, the phone dock).
Baseline on the untouched draft: FAQ 0.00% on both, home 0.86% desktop / 0.13% phone (the
carousels and countdowns move).

    bun run --env-file=.env scripts/waimers-native/shot-diff.ts --paths /,/pages/faq

## Piece 3: Blocks kit, video and countdown

The shared blocks the Blocks theme does not make itself live in their own files, so the two
sets grow without touching each other: `packages/blocks/src/components/blocks-kit/`,
`sections/blocks-kit.tsx` (configs), `sections/blocks-kit-fields.ts` (field helpers, `kitBlock`),
`sections/blocks-kit-types.ts` (the type list, import-free) and copy in `data/blocks-kit.ts`.
Three one-line hooks into shared files: `BLOCKS_IN_GROUPS` (every Blocks group and section slot
takes the kit), the `blocks` theme pack and its Add menu group (`section-categories.ts`), and
`createBlocksConfig` (`puck-config.tsx`).

- **Video** (`KitVideo`): a file from Files with an optional phone file (`<source media>`),
  poster, fit (cover / contain), shape (16:9, 4:5, 1:1, its own, fill the group), muted autoplay
  loop or controls, "main picture" (preload). Unsafe or empty addresses draw nothing.
- **Countdown** (`KitCountdown`): to a date, or to today's cut-off hour in the store's time zone
  (Zero Drift's ships-today), as text (`{time}` in the sentence) or boxes; a placeholder until the
  page is live, so server and browser markup match; "after" text or hidden once it ends. The
  arithmetic is pure (`countdown-time.ts`).

Tests: blocks `test/blocks-kit.test.tsx` (7), `theme-packs.test.ts` updated for the pack.

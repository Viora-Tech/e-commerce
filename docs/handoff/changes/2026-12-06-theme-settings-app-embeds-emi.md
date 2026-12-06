# Theme settings "Core", App embeds rail, EMI as an app embed

**6 December 2026, on `dev`.** Follows `2026-12-06-theme-editor-inspector-toolbar.md` (batch C).
Batch D of the theme editor v2, plus two small fixes from testing batch C.

## Small fixes

- **A leftover draft equal to the saved page counts as saved.** Core `loadTemplate` returns
  `saved` beside a real draft and drops a draft whose comparable JSON equals the saved one. The
  editor normalises both (`loadedDocs` in `lib/customize-doc.ts`), primes `useTemplateDrafts`
  with the saved parts (`prime(parts, savedParts)`) and asks `compare` whether anything is
  unsaved. An add then undo no longer shows "Unsaved changes" or the leftover-draft toast.
- **"Use content from…" was cut off** beside "Add item": now "Use store content"
  (`data/dynamic-sources.ts`; docs updated).

## Theme settings (Figma 1233:312, the "Core" design)

- `theme-panel.tsx`: Preview mode (light/dark, when dark mode is on), Palette (preset tiles,
  Reset, Undo note), Colours (swatches) and **Colour schemes as swatch cards**
  (`theme-scheme-cards.tsx`, painted in each scheme's own colours, says which pages use it) are
  open; then "More settings" folds Typography, Buttons, Layout, Product cards, Cart, Social media,
  Logo & favicon, Custom CSS with what each is set to now (`FoldedGroup` gained `summary`), and
  the Checkout branding link. The drill-in view and its Back button are gone.
- **Imported themes** use the same folded rows for their own `settings_schema` groups
  (`imported-theme-settings.tsx`; `imported-settings-group.tsx` is now just the group's fields).
  The unused group-icon helper went with the rows.
- **No developer words**: `schemaText` (core `theme-import/fields.ts`) no longer returns a key
  path when the theme's locale lacks a `t:` key; it reads the key as words (`humanKey`:
  `t:settings_schema.logo.name` → "Logo"). Setting labels without a label fall back the same
  way instead of the raw setting id.

## App embeds (Figma 1234:163)

- Own rail button (puzzle icon) right after Theme settings (`customize-rail.tsx`); still also
  in the top bar's ⋯ menu.
- Each embed is one row (`app-embed-row.tsx`): the app's icon, the embed's name, one line on
  what it does, a switch. Switched on, its settings show below (advanced ones under Advanced).
  The search box shows only with more than 6 embeds.
- Switching an embed on then off again is no change ("All changes saved"):
  `sameThemeSettings` in `lib/customize-app-embeds.ts` ignores an embed entry that only repeats
  the embed's defaults.

## EMI offers app embed

- Installing **EMI & pay later** no longer shows EMI on the store by itself. New embed
  `emi-pay-later/Offers` ("EMI offers", `emiEmbeds` in `packages/plugin-emi/src/blocks.tsx`,
  registered on the manifest and in `commerce.blocks.config.ts`), off by default, with two
  settings: **Under the price on product pages** and **On product cards** (Show/Hide, both Show
  when turned on). It draws nothing itself.
- Core `theme/emi-embed.ts`: `emiPlacement(theme)` says where the offer shows;
  `emiRootAttrs` puts `data-emi-price` / `data-card-emi` on the root (our shell and now the
  imported shell too).
- **Carry-over, no DB migration**: `getTheme` and `liveThemeSettings` read a theme without a
  saved EMI embed through `withCarriedEmi`: if the product template's `MainProduct` has
  `showEmiHint: true` saved, or `cards.showEmi` is `true`, the embed reads as on with just those
  places. One small read of the product template, only while the embed is unsaved. Saving theme
  settings writes it for good. Unset (the old "on by default for our themes") is not carried, as
  asked: such stores now show nothing until the embed is turned on.
- Storefront: the product page passes `showEmiHint: emiUnderPrice` to `ProductView`
  (`requestThemeSettings` in `lib/store-layout.ts`); the layout's tiles use `requestTileEmi` in
  `lib/emi-offers.ts`. In a preview both are always drawn and CSS hides them while the embed is
  off (`.product-info__under-price`, `.product-card__emi`), so the canvas follows the switch at
  once; the live store follows after Save/Publish.
- Removed: the Product cards "Show EMI on product cards" switch and the product section's
  "EMI hint under the price" field (the props are still read for the carry-over).
- Plain-HTML path: draws only imported Liquid home and pages, which have neither our product
  buy box nor our cards; the embed renders `null` in `AppEmbeds`, so nothing changes there.
- Own-theme canvas (admin-rendered Puck) never drew the EMI card or tile line; still the case.

## Other apps that add things to every page (not moved)

| App | Shows | Turned on by |
| --- | --- | --- |
| Inbox (Online store chat) | chat button | Already in App embeds (Inbox's own widget setting) |
| Loyalty points | rewards launcher | Already an app embed (`loyalty/…`) |
| Reviews | floating tab | Already an app embed |
| Affiliates | referral pop-up | Already an app embed |
| Cookie banner | consent banner | Settings → Customer privacy; legal, not an embed |
| Cart drawer & upsells | cart drawer, sticky add to cart | The app's own settings (replaces the theme's cart) |
| Pixels / Chatwoot | scripts, chat | The app's own settings; not visible widgets / legacy chat |

None is the same small pattern as EMI, so none moved.

## Tests

- New: core `theme/emi-embed.test.ts`, admin `apps-panel-emi.test.tsx`,
  `lib/customize-app-embeds.test.ts`.
- Updated: core `theme.test.ts` (root attributes), `templates.test.ts` (`saved`), plugin-emi
  `blocks.test.tsx` (embed), admin `theme-panel.test.tsx`, `customize-rail.test.tsx`,
  `imported-theme-settings.test.ts`, `use-template-drafts.test.ts`.
- Ran: those, plus core `app-embeds`/`library`, blocks `product-card-emi`,
  `zero-drift-main-product`, `product-page-parity`, `emi-offers-view`, storefront
  `emi-tiles`, admin `apps-panel-inbox`, `i18n`, `customize-doc`. Typecheck: admin, storefront,
  blocks, plugin-emi clean; core only the known `market-currency-payment.test.ts` errors.
  `lint:components` clean on touched files (soft-cap warnings only).

# UI polish rules on the merchant phone app (31 Dec 2026)

Branch `ui-polish-merchant-app` (from `origin/dev`). Only `apps/merchant`. Checked against
`docs/conventions.md` "UI polish" (rules 1-21 and Transitions), with the owner's 18 Dec note:
every tab or segment switch glides its pill and the list below plays its staggered entry again.

## Orders tabs (owner's 18 Dec note)

Already fixed on 18 Dec in `aec7158f5`. The Orders pills glide front edge first and the rows play
their entry again (the list is keyed by the tab). Nothing to change.

## Switchers checked

- `SegmentedTabs` (Orders, Products, Search, Analytics, Customers, Discounts, Inbox, Returns,
  Shipments, Unfinished, and the sheets that use it): the pill glides front edge first, and with
  reduced motion it jumps. Every list screen keys its list by the tab, so rows play their entry
  again. No change.
- Main tab bar: the pill glides front edge first and the pages cross-fade. No change.
- Store › Appearance (Light · Dark · Phone setting): the pill jumped. **Fixed.**
- New order › Discount sheet (Amount · Code): the fields swapped at once. **Fixed.**
- Create shipment with more than one parcel (Parcel 1 · Parcel 2): the box card and courier rows
  stayed where they were. **Fixed.**
- Unfinished › Left checkouts: the summary card popped up at once on a tab change. **Fixed.**
- Hold reasons, pickup day and time, and box size: picker rows with nothing changing below. The
  pill already glides.
- Answer chips (`ChoiceChips`), amount chips, Home's three figures under today's sales, radio
  rows: these are choices or on/off buttons, not tabs. They change at once (rule 18). No change.

## What looks different (plain words)

1. Store › Appearance: the dark pill now slides to Light, Dark or Phone setting instead of
   jumping. The front edge moves first. The words fade to white as the pill arrives.
2. New order › Discount: when you switch between Amount and Code, the fields slide in from
   slightly below with a fade. They also do this once when the sheet opens.
3. Create shipment with several parcels: when you switch parcel tabs, the package card fades in and
   the courier rows come in one after another. The package card also does this once when the page
   opens.
4. Unfinished › Left checkouts: the summary card slides in with its rows when the tab opens.

Reduced motion: the pill jumps and Reanimated skips the entry movement, as on the other tabs.

## Checks

- TypeScript 7 on `apps/merchant` (in `wt-spa`, under its lock): no errors in the changed files.
  `src/app/_layout.tsx` already had one error (`global.css` import) before this change, and
  `packages/blocks` and `app.config.ts` show errors unrelated to it.
- `scripts/check-components.ts`: no merchant errors. `scripts/check-plain-elements.ts`: 0 errors.
- Not run on a phone (no Expo or Metro allowed here). The owner should look at the four changes in
  Expo Go.

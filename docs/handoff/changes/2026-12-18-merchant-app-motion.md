# Merchant app: motion (18 Dec 2026)

Owner-approved motion for the Expo merchant app (`apps/merchant`). Only motion was added; colours,
spacing and sizes are unchanged. Everything uses Reanimated 4 (no old `Animated` API), animates
transform and opacity (the tab bar pill's width is the one exception, as the "Tab pill" rule in
`docs/conventions.md` asks for front edge first, back edge after), and turns movement off when
the phone's "reduce motion" setting is on.

## Reusable pieces

- `src/lib/motion.ts`: press scales (0.97 buttons, 0.98 cards/rows), springs, the web's ease-out
  curve, stagger timing, count-up length and `tapHaptic()` (light expo-haptics tap).
- `components/press-scale.tsx`: a Pressable that shrinks while held and springs back; `haptic`
  adds the light tap.
- `components/stagger-item.tsx`: a row that fades and slides in on first appearance, delayed by
  its place (capped at 8 rows, so long lists never wait); `fresh` drops a new row in from above.
  Rows below glide when one is inserted.
- `components/skeleton-block.tsx`: a grey shape with a soft shimmer sweep (react-native-svg
  gradient, no new package). `skeleton-rows.tsx` now uses it; `order-skeleton.tsx` is the order
  page's loading state.
- `components/animated-number.tsx`: counts to a new value (first value from 0).
- `components/fresh-flash.tsx` + `hooks/use-fresh-ids.ts`: a new order at the top of the list
  after a refetch glows faint green once. The first load, switching tab and "Show more" never
  count as new.
- `components/tab-bar-item.tsx`: one tab of the floating bar (icon bounce, label fade).

## Where

- Screen changes (`components/root-navigator.tsx`, the root Stack): pages slide in from the
  right and back out; the store switcher rises from the bottom; sign-in and the tabs cross-fade.
  Reduced motion: cross-fades only.
- Tab bar: the white pill glides to the tapped tab, the icon does a small bounce, tabs resize with
  a short glide.
- Press shrink: pill buttons, icon buttons, menu rows, order rows, store rows, segmented tabs, the
  Next step card, tab bar items. Haptic on Send code, Verify, switching store and Create shipment.
- Lists: order rows (across the day groups), Home to-do rows, store rows and the order page's
  cards enter one after another. Pull to refresh: Android spinner now ink on white; the store
  switcher gained pull to refresh.
- Home: today's sales, orders and visitors count up; grey shimmer shapes stand in while they load
  and the numbers fade in.
- Loading: shimmer skeletons on Home, Orders and the order page. Products is still "Coming soon",
  so it has nothing to load.

## Checks

`tsc` for `apps/merchant` has no errors in `src/` (the existing errors from shared packages and
`app.config.ts` are unchanged), biome and `lint:components` are clean for the app, and the iOS and
Android dev bundles from Metro return 200. Not yet seen on a phone.

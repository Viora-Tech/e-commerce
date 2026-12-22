# Merchant app: premium polish pass (22 Dec 2026)

The owner said the phone app "doesn't feel premium". Most of the motion and layout work was already
in (gliding tab pills, staggered rows keyed by tab, skeletons, count-up numbers, press shrink, Home
counts in one card since 21 Dec). This pass fills the gaps that were left. No new screens, no new
layouts, no new packages, product detail/edit screens untouched.

## What changed

- **Even-width figures.** `TABULAR` in `lib/theme.ts` (`fontVariant: ['tabular-nums']`; NativeWind
  does not map the `tabular-nums` class). Used by `AnimatedNumber` (so every counting number stops
  shaking: today's sales, metric tiles, Home counts), order/customer/return/risk rows' totals,
  `MoneyLine`, `Figure`, `StatStrip`, the day totals above order groups, filter-pill counts and the
  Store menu's numbers.
- **Tab bar pages cross-fade** (`(tabs)/_layout.tsx`, `animation: 'fade'`; none with reduced
  motion) instead of snapping.
- **Selection tick.** A faint selection haptic (`selectHaptic` in `lib/motion.ts`) when the bottom
  tab or a filter pill really changes; tapping the open one stays silent.
- **Header hairline.** `Screen` fades in a hairline under the page header once the body scrolls
  under it, so the header reads as its own layer. It only touches the line when the side changes.
- **Bold status chips.** `StatusChip` words are semibold, after the owner's bold badge look.
- **Press feedback and 2.75rem targets** for the last plain `Pressable` links: "Open settings" and
  "Try again" on Order alerts, "Resend code" and "Change email" on sign-in.

## Left alone on purpose

- Product detail/edit screens and their components (another agent was working there).
- Spinners that are inline busy marks (pill buttons, store switch, AI replies, older chat
  messages): a skeleton there would be heavier, not better.
- Home layout: the 21 Dec changes already answer the crowding and the three boxes in a row.

## Checks

Type check (TypeScript 7, no `src/`/`test/` errors), Biome on the changed files, component
structure check, vitest `palette`, `serials`, `orders`, `home` (54 passed). Not seen on a phone.

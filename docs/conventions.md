# Code conventions

## React component files

One file, one component. Every `.tsx` under `apps/*/src`, `packages/blocks/src`,
`packages/editor/src` and `packages/ui/src` (vendored `packages/ui/src/components/shadcn/**`
excepted) follows this order. `bun run lint:components` enforces it and runs as part of
`bun run lint`.

1. `'use client'` only when the file needs browser APIs, state or effects.
2. Imports.
3. `type XProps = { ... }`. Never `interface` (the one exception is `declare global { interface Window }`).
4. Pure helpers and constants at module scope. Nothing that does not close over props or
   state belongs inside the component.
5. Exactly one component, exported as `export default function ComponentName()`. Named
   exports of components are not allowed; named exports of types and helpers are fine. Small
   private sub-components may sit below the default one if they are not exported; anything
   another file needs gets its own sibling file.
6. Component body, in this order, each section headed by its comment (omit a comment only
   when that section is empty):
   - `// Hooks` (context and custom hooks, then `useState`, then refs, then `useEffect`)
   - `// Helpers` (arrow functions that need component scope)
   - `// Event handlers` (arrow functions named `handleX`)
   - `// Early returns` (`if (!data) return <Empty />`; a const the guard needs may sit just above it)
   - `// Render logic` (derived values the JSX uses)
   - a single render `return`
7. No `useCallback`, `useMemo` or `React.memo`. The React Compiler memoises.
8. Soft cap 300 lines, hard cap 500. Split into sibling files rather than growing.

Naming: files are kebab-case and named after the component (`order-status-cell.tsx` default-exports
`OrderStatusCell`); import with `import OrderStatusCell from './order-status-cell'`. Package
barrels re-export with `export { default as X } from './components/x'`. Copy lives in `data/<feature>.ts`, never inline,
and admin components read it through `useCopy(x)` (client) or `await getCopy(x)` (server) so it
follows the member's language (Hindi overlays live in `data/hi/`; developer docs, "Admin
languages"). Sizes are rem, never px.

### Example

```tsx
'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import { tagsContent as copy } from '@/data/tags'
import { api } from '@/lib/api-client'

type TagsCardProps = {
  orderId: string
  tags: string[]
  onChanged: () => void
}

const MAX_TAGS = 20

function normalise(tag: string): string {
  return tag.trim().toLowerCase()
}

export default function TagsCard({ orderId, tags, onChanged }: TagsCardProps) {
  // Hooks
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)

  // Helpers
  const persist = async (next: string[]) => {
    setSaving(true)
    try {
      await api.orders.setTags({ id: orderId, tags: next })
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  // Event handlers
  const handleAdd = async () => {
    const next = normalise(draft)
    if (!next || tags.includes(next)) return
    await persist([...tags, next])
    setDraft('')
    toast.success(copy.saved)
  }

  // Early returns
  if (tags.length >= MAX_TAGS) {
    return <p className="text-body text-muted-foreground">{copy.limit(MAX_TAGS)}</p>
  }

  // Render logic
  const canAdd = !saving && normalise(draft).length > 0

  return (
    <div className="flex gap-2">
      <Input value={draft} onChange={(e) => setDraft(e.target.value)} disabled={saving} />
      <Button onClick={handleAdd} disabled={!canAdd}>
        {copy.add}
      </Button>
    </div>
  )
}
```

### What the checker reports

| Rule | Message |
| --- | --- |
| `interface` outside `declare global` | `interface "X": use type` |
| Component as a named export | `component "X" is a named export: use export default` |
| Second default-exported component | `second default-exported component "X": one component per file` |
| `function name()` inside a component | `nested function "name" in X: use a module-scope helper or an arrow` |
| `function handleX()` inside a component | `handler "handleX" must be an arrow function` |
| Statement out of phase | `"x" belongs in hooks but appears after helpers and handlers in X` |
| Second full `return` | `X has more than one top-level return` |
| `useCallback` / `useMemo` / `memo(` | `useX() is banned (React Compiler handles memoisation)` |
| No section comments in a component with hooks or arrows | warning |
| Over 500 lines | error; over 300 lines: warning |
| `'use client'` file (`.tsx` or `.ts`) importing or re-exporting a value from `@commerce/core` or `@commerce/db` | `'use client' module imports values from "@commerce/core", which pulls the database driver into the browser` |

### Client modules and the server barrels

`@commerce/core` and `@commerce/db` are server barrels: their root entry pulls in Drizzle and
postgres. A `'use client'` module that imports a value from either drags a database driver into
the browser bundle, which fails the build (it happened four times before this rule). In client
code, import types from the barrels (`import type { X }` or `import { type X }`) and import values
from the pure subpaths that exist for this: `@commerce/core/catalog`, `/permissions`,
`/segments`, `/navigation`, `/adjustments`, `/emi` and so on. If the value you need has no pure
subpath yet, move it into one rather than importing the barrel.

## shadcn parts

Controls are shadcn parts from `@commerce/ui/shadcn/<file>` (files in
`packages/ui/src/components/shadcn/`), not plain HTML. How to put them together: the `shadcn` skill.

| Instead of | Use |
| --- | --- |
| `<button>` | `Button` |
| `<input>`, `<textarea>` | `Input`, `InputGroupInput`, `Textarea` |
| `<input type="checkbox">` | `Checkbox` (forms), `Switch` (settings) |
| `<input type="radio">` | `RadioGroup`, `ToggleGroup` |
| `<select>` | `Select`, `Combobox` |
| `<label>`, `<table>`, `<dialog>` | `FieldLabel` or `Label`, `Table`, `Dialog` or `Sheet` |

- **Admin:** all of them. **Shop:** tick boxes, radios and selects; its buttons and text fields are its
  own, to keep the pages light. `packages/blocks` (theme sections) is not checked.
- `bun run lint:shadcn` fails on a new plain control. The ones from before 20 Dec 2026 are counted
  in `scripts/plain-elements-baseline.json` and may stay until that screen is worked on. After
  replacing some, run `bun run lint:shadcn --lower`; it can only lower the counts. A moved or
  renamed file takes its entry along by hand.
- On shop pages that load `globals.css`, Tailwind does not read `packages/ui`, so a shadcn part loses
  classes the shop does not use itself. Set its corners, colours (`ck-*` in checkout), focus ring and
  touch area in the shop's file (`contract-sign-form.tsx`), and look at it in the browser.
- Hidden and file inputs are allowed. When a plain control is truly needed, say why in a comment on
  the line above: `plain-element-ok: <reason>`.

## Storefront theme CSS (the Zero Drift port exception)

New code uses Tailwind. The one exception is `packages/blocks/src/styles/`: the storefront
sections are ports of our own Shopify theme (Zero Drift, formerly Glide, the owner's `Shopify/theme` repo), and their BEM
stylesheets are ported alongside them (`section-<name>.css`, imported by `styles/index.css`) so
the rebuild stays pixel-faithful and a theme change can be diffed against the original file.
Those files still follow the other rules: rem sizes, colours from the theme's CSS variables,
never hardcoded. Inventory and status of the port: `docs/design/zero-drift-theme-port.md`.

### Page stylesheets

Every storefront page links one stylesheet of its own: the whole stylesheet (`globals.css`, then
the section files) with the rules left out that nothing on that page can use, in the same order.
`next build` is preceded by `apps/storefront/scripts/page-styles/build.mjs`, which reads the source
of every section, page and app and notes the classes each can ever use, what opens after a click
included. At run time `PageStyles` (`components/theme/page-styles.tsx`) adds up what the page shows.

- A page drawn by `renderTemplate` or `SystemPanel` has its stylesheet already. Any other new
  `page.tsx` under `app/-s/` draws `<PageStyles page="page:<name>" />` and gets a line in `PAGES`
  in `scripts/page-styles/units.mjs`. `coverage.test.ts` fails when one is missing.
- Write class names whole, or as a template with a fixed beginning (`` `btn--${kind}` ``). A name
  glued together from pieces, or kept in the database, cannot be found in the source.
- Localhost keeps the whole stylesheet, with hot reload. To see the real ones:
  `node scripts/page-styles/build.mjs` in `apps/storefront`, then start it with `PAGE_STYLES=on`;
  run the script again after a change.
- `bun run check:page-size` prints what typical pages download and fails above 80 KB of CSS.

### Page scripts

A page downloads the browser code of the sections it draws and no more: import a browser part from
`@commerce/blocks/parts`, never from its own file, and keep zod and other large helpers out of
client files every page loads. `apps/storefront/scripts/page-size/js.mjs` holds a limit for the
first-load scripts of home, collection, product, cart and checkout. The storefront's image build
runs it after `next build`, so a release over the limit stops and the old shop stays live. Raise a
limit only on purpose, in the same commit as the reason. For an urgent fix, build with
`PAGE_SIZE_CHECK=0`.

## Motion

One motion system for the admin and the storefront, after Emil Kowalski's rules (the
`emil-design-eng`, `review-animations` and `mobile-native` skills). The tokens are defined twice,
once per app, with the same values:

- Admin: `packages/ui/src/styles.css` (`@theme` curves, `:root` durations, the `motion-*` utilities).
- Storefront: `packages/blocks/src/styles/base.css` (`:root`, top of the file).

| Token | Value | Use |
| --- | --- | --- |
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | anything entering or leaving, presses |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | something moving across the screen |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | sheets and drawers |
| `--duration-press` | 140ms | `:active` press feedback |
| `--duration-tooltip` | 150ms | tooltips |
| `--duration-popover` | 180ms | popovers |
| `--duration-dropdown` | 200ms | menus, selects, comboboxes |
| `--duration-modal` | 250ms | dialogs, backdrops |
| `--duration-drawer` | 350ms | sheets |
| `--motion-exit-ratio` | 0.7 | exits run at 70% of their entry |
| `--motion-press-scale` | 0.97 | pressed buttons (cards: `--motion-card-press-scale` 0.98 on the storefront) |

The `ease-out` and `ease-in-out` Tailwind classes resolve to these curves in both apps.

Rules:

- **Name the properties.** `transition-[color,background-color,scale]`, never `transition-all` /
  `transition: all`. Animate `transform`/`scale`/`opacity`; avoid width, height, margin.
- **Never `ease-in` on UI.** It starts slow, which reads as lag. Enter and exit use `--ease-out`.
- **Under 300ms** for UI (drawers excepted). Exits are quicker than entries.
- **Nothing appears from nothing.** Entries start at `scale(0.95–0.97)` with `opacity: 0`, never
  `scale(0)`.
- **Press feedback on every pressable.** `<Button>` (packages/ui) and the storefront `.btn` already
  do it: `:active` scales to `--motion-press-scale` with a 140ms ease-out, disabled buttons stay
  still. Cards and tiles that are links or buttons: add `motion-press` in the admin (it owns the
  element's transition, so use it instead of `transition-shadow`); on the storefront use
  `active:scale-(--motion-card-press-scale)` with a `scale` transition.
- **Popups grow from their trigger.** Base UI popovers, menus, selects and comboboxes use the
  `motion-popup` utility, tooltips `motion-tooltip`: `transform-origin: var(--transform-origin)`,
  `data-starting-style`/`data-ending-style` at opacity 0 + scale 0.97, CSS transitions (they
  retarget when reopened mid-way; keyframes restart). Dialogs use `motion-dialog` and stay centred.
  Every admin tooltip shares one `TooltipProvider` (`components/layout/motion-provider.tsx`), so
  after the first one the next opens instantly (`data-instant`, no animation).
- **Hover only with a mouse.** Both apps override Tailwind's `hover:` variant to
  `@media (hover: hover) and (pointer: fine)`, so `hover:`, `group-hover:` and `peer-hover:` never
  stick on a phone. Handwritten theme CSS wraps its `:hover` rules in the same query and keeps
  `:focus-visible` outside it.
- **Reduced motion keeps fades, drops movement.** Each app has one rule that sets the
  `--motion-*-scale` and offset tokens to "no movement" under `prefers-reduced-motion: reduce`.
  Motion (motion.dev) components follow the OS setting through `MotionConfig reducedMotion="user"`
  in the admin root; storefront components check `useReducedMotion`.
- **Feel native on a phone.** The storefront sets `viewport-fit=cover` (root layout), so fixed
  bottom bars, drawers and page margins pad with `env(safe-area-inset-*)`. Full-height panels use
  `dvh` (app-like) or `svh` (heroes, pinned stages), never `100vh`. Fields are at least 16px on
  touch screens so iOS does not zoom. Controls get `touch-action: manipulation`; scrollable
  drawers and overlays get `overscroll-behavior: contain`. Never disable zoom.

## Smooth UI

The admin has to stay at 60 fps on an ordinary Windows PC in Chromium (Chrome, Edge, Brave), where
the GPU work below showed up as choppy scrolling, menus and drawers (November 2026). The
`smooth-ui` sweep (`docs/guardrails.md`) checks rules 1 and 2.

1. **No `transition-all`.** Name the properties (see Motion above). Do not transition width,
   height, padding, margin, top or left on anything that repeats (rows, cards); use `scale`,
   `translate` and `opacity`.
2. **No backdrop blur on big, fixed or sticky surfaces** (bars, headers, scrims, menus, the save
   bar). Chromium redraws a backdrop blur on every frame that anything behind it scrolls or moves.
   Floating layers use the solid `glass-bar` / `glass-popover` utilities (`--raised` /
   `--popover`); scrims use `glass-scrim` (a tint, no blur). A blur is fine only on something
   small and short-lived over a still background (a drop-zone hint), with an allow-list reason.
3. **No filters or big shadows animated across many elements.** Hover shadows are for one card at
   a time (`card-lift`, `motion-press`), never every table row. A large `blur()` that sits under
   content that repaints (a chart's hover line) gets its own layer with `will-change-transform`,
   as `home/hero-glass.tsx` does; never put `will-change` on many elements.
4. **Animation loops stop when nobody sees them.** A `requestAnimationFrame` loop (the globes)
   pauses in a hidden tab and while scrolled out of view (`IntersectionObserver`), and never reads
   layout or `getComputedStyle` per frame: read once, re-read when the input changes.
5. **The shell renders rarely.** State in `admin-frame.tsx`, the sidebar and the top bar changes
   on navigation or a user action, not on scroll ticks, timers or polls; a poll or a ticking
   label lives in the small component that shows it (the bell, `RollingText`), never in a
   provider or the layout. Context values are primitives or memoised by the React Compiler.
6. **Long lists are paged** (`ResourceTable`, 25 to 100 rows). `content-visibility` has no effect
   on table rows (`tr` cannot be contained), so a list that must render hundreds of rows uses a
   virtualiser instead.

## UI polish

Check these before calling a screen done, in the admin, the storefront and theme blocks. They come
from three posts the owner picked on 16 and 17 Dec 2026
([17 polish tips](https://www.instagram.com/p/Dg2mDu4Rx75/),
[10 transitions](https://www.instagram.com/p/Dg_YniKNg2k/),
[10 UI/UX tips](https://www.instagram.com/p/DgOXXIOtR2O/)), corrected where a tip was only half
right. The `ui-polish` sweep (`docs/guardrails.md`) checks the ones marked *checked*.

### Layout and type

1. **Few alignment lines.** Icon, title, text and button in one card share one left edge. A new
   edge needs a reason.
2. **A highlight sticks out, its text does not move.** The background of a selected or hovered row
   extends past the text, so its label stays in line with the rows around it.
3. **Button labels stay on one line** (`whitespace-nowrap`). If it does not fit, shorten the label
   or stack the buttons; Hindi labels are longer, so check them too.
4. **Nothing scrolls sideways** at 20rem wide. Text people type (URLs, emails, SKUs) gets
   `wrap-anywhere`, flex children get `min-w-0`. A wide table scrolls inside its own box.
5. **No thin text.** Weight 400 or more everywhere; `font-thin`, `font-extralight` and
   `font-light` are not used (*checked*). A merchant's own font choice in a theme is theirs.
6. **0 and O look different in codes** people read or type out (coupon, gift card, OTP, SKU,
   tracking number). In the admin use `font-mono`: Geist Mono marks its 0, and Plus Jakarta Sans has
   no slashed zero, so `slashed-zero` does nothing there. In a theme, `slashed-zero` works only if
   the shop's font has the feature. Not in prices.
7. **Hang the quote mark** of a large quote outside the text edge, so the words line up with what is
   above and below. Where there is no room beside it (phones), leave it inside.
8. **Screen heights.** `svh` for a hero or first screen, so the button is visible with the browser
   bar showing and nothing jumps. `dvh` for drawers, editors and app panels that must fill what is
   visible. Never `h-screen` or `100vh` in a class (*checked*).

### Colour

9. **Our tokens first.** Status, text, border and surface colours come from the design tokens or the
   theme's settings, never a stock green or red. (`hardcoded-colours` sweep.)
10. **Shades keep the hue of what they sit on.** On a coloured card, borders, muted text and
    buttons are lighter or darker shades of that colour, not grey. The admin is neutral on purpose.
11. **Shadows on a coloured surface take its hue**, darker. Plain black at low opacity is right on
    white, grey and black.
12. **Ease a gradient over a picture.** A two-stop fade shows a hard band where it ends; add two or
    three stops in between, and check the text on it still reads.
13. **Fade overlapping things as one group.** Put `opacity` on the parent of stacked avatars or
    pictures, not on each one, or they show through each other.

### Meaning and access

14. **Say it in words, not only colour.** "Past due" with an icon, not a red date. The same for
    stock, payment and delivery states.
15. **Keep the focus ring.** `outline-none` only with a visible `focus-visible` style, or
    `focus-within` on the box around a field. Tab through the screen once.
16. **Every public page has its own title, description and share picture.** No framework default.

### Speed and choices

17. **Answer within 400ms.** A like, switch or filter shows its new state at once and is put back with
    a message if the server refuses. Never for payments, stock, refunds or anything sent to a
    customer: those show a loading state and wait for the real answer.
18. **The more often something is used, the less it moves.** Arrowing through a menu, search results
    and table rows change instantly. Save the movement for things seen rarely.
19. **Big, close targets.** At least 2.75rem for touch, and the main button near what it acts on. Use
    padding to enlarge a small icon's click area.
20. **Fewer choices at once.** One main button per screen; group long lists and put rare options
    behind "More". Do not hide what people need to decide, such as price, delivery or fees.
21. **Dim what is behind a dialog.** Dimming is enough; a heavy blur is slow on cheap phones.

### Transitions

Everything here also follows "Motion" and "Smooth UI" above: `transform`, `opacity` or `clip-path`,
under 300ms, and no movement under reduced motion.

| Transition | Rule |
| --- | --- |
| Menu grows from its button | Always. `motion-popup` already does it. |
| Smooth movement | Aim for the screen's own rate, 60 fps or more. 24 fps is not a target. |
| Success on a button | A tick and one soft pulse after a save that really worked, with the word "Saved". Never a loop. |
| Card opens into its details | Grow the same card where it opens in place. A real new page stays a page. |
| Icon swap (copy to tick) | Cross-fade with a small scale. Blur is optional, and only on the icon. |
| End of a scroll list | Leave the phone's own bounce alone; do not build one. |
| Picture reveal | A `clip-path` wipe, once, below the first screen. Never on the main product picture or a hero: it delays what people came to see. |
| Switch | The knob may stretch a little while it slides and lands round (`scale`, not `width`). |
| Tab pill | The marker glides between tabs: front edge first, back edge after. |
| Skeleton to content | Fade into the content, at the same size, so nothing jumps. Never delay content that is ready for the effect. |
| Button to progress | Only with real progress, and only for work over about a second. Otherwise the button's normal loading state. The button keeps its size and the result is said in words. |
| Search icon to field | Only where space is tight. A list page's search stays open. |
| Hold to confirm | For a delete that can be undone or redone. It needs a keyboard way (hold Enter or Space) and a label that says "Hold to". It never replaces ConfirmDialog for something permanent. |
| Magnetic button, tilt while dragging, filling heart | Decoration. Storefront only, one per page at most, with a mouse only, and never on Add to cart, checkout or payment. |

Adding one of these to a screen that already exists is a visible change: ask the owner first.

## Inline editing in theme sections

Text drawn on the canvas uses the field helpers in `packages/blocks/src/sections/inline-fields.ts`
(`inlineText`, `inlineTextarea`, `inlineRichtext`), so merchants click it in Customize and type.
In the editor Puck passes those props as React nodes, so a section only renders them, never
calls string methods on them or puts them in attributes. Body copy is Puck `richtext` (HTML) drawn
with `components/rich-copy.tsx`, which also reads older plain-string values.

## Code from other projects

Adapting open-source code is fine when its licence allows it and we keep its notice. Follow the
checklist in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md): permissive licences only (MIT,
BSD, Apache 2.0), the full licence text beside the code, a comment on each adapted file, and a row
in the root index. GPL, AGPL and source-available licences are ideas only, never copied code.

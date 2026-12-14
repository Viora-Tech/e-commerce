# Editor sidebars, Shopify copy (14 Dec)

The theme editor's chrome rebuilt from the approved Figma section "Editor sidebars · Shopify copy ·
14 Dec" (file YmMNC5JOimqg61sI0eFI5a, node 1289:11813, page "Storefront · Theme editor"). Light
design approved by the owner; dark mode comes from the shadcn tokens (theme tokens only, no hex).
Done in three batches, one commit each.

## Batch 1: top bar, panel switcher, Sections tree (frames 10 and 1)

- **No icon rail.** `CustomizeRail` is now a horizontal switcher in the top bar's left side, after
  the back arrow: Sections, Theme settings, App embeds | Add section (+), Pages, Media, Build with
  AI, Page settings, Help. Tooltips sit under each button; Add section shows its `/` key. The open
  panel sits on a muted tile. The layout hands the switcher to the top bar through
  `PanelSwitcherContext` (`lib/customize-panel.ts`), because the editor builds the top bar while the
  layout owns the open panel. `data-rail-add` stays on "+", so `/` still works; the Add popover now
  opens under "+" instead of beside it.
- **Top bar layout:** left = back + switcher; centre = theme name, Live/Draft chip, page picker;
  right = Inspector arrow, device switch, zoom, undo, redo, save status, ⋯, then **Save | ▾**
  (`save-split-button.tsx`). Save waits for a change as before. On a draft theme Publish moved
  into the ▾ menu (same `onPublish`, members without publish rights get no ▾). The live theme has
  Save alone. New copy key `bar.saveMenu` ("More save options", Hindi added).
- **Sections tree:** the selected row is filled in `bg-primary text-primary-foreground` (near-black
  in light, near-white in dark) instead of the 10% wash plus left bar; its eye, ⋯, chevron and
  detail text follow in primary-foreground. Row icons are plain glyphs (no tinted tiles). Group
  headings read "Header", "Template", "Footer" in 0.8125rem semibold foreground; "On every
  page" moved to the heading's tooltip. "Add section" and "Add block" use the ringed ⊕ in regular
  weight, muted (foreground on hover) so a deep tree stays quiet, never blue; "Add section" opens the footer group (first row) as in Shopify. The insert line between rows is
  primary, not link blue. The Layers title is 0.875rem semibold with a 3rem header.

Not matched to the frame:

- Shopify's panel shortcuts (Ctrl+1/2/3) were not added: that would be new behaviour. Only "+"
  shows a key (`/`, which already worked).
- The Shopify frame shows the theme name on the left; ours keeps it in the centre beside the page
  picker, as frame 10 of our redesign.

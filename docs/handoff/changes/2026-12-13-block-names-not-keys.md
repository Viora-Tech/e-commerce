# Theme editor: blocks named in words, never by a stored key (13 Dec)

Follow-up to the list-items-as-blocks change. Footer Menu blocks read "footer-shop · Menus" in
Layers and "footer-shop" as the block panel title (the menu handle).

- A block row's name is now, in order: the item's own words (heading, title, question, text,
  label…), a name from the store (a footer Menu block: its menu's name, or the parent item it
  stands for), the list's summary when it is readable (a choice's value shows as its option label:
  "instagram" → "Instagram"), else "Menu 3" / "Announcement 2" (the list's word, numbered).
  A summary that looks like a stored key or handle (`footer-shop`, `full_bleed`) is never shown.
- The Footer's Menu summary no longer falls back to the handle.

Files: `apps/admin/src/lib/customize-item-blocks.ts` (`nameOf`, `humanSummary`),
`lib/customize-store-menus.ts` (`storeItemName`), `section-tree-item.tsx`,
`item-block-inspector.tsx`, `packages/blocks/src/sections/zero-drift/footer.ts`.
Checks: admin typecheck clean; `customize-item-blocks.test.ts` (new naming test) and
`section-tree-item.test.tsx` pass. Not checked in the browser by me.

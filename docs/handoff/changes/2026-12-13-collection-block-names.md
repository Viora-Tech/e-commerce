# Collection list blocks named by the collection title

**What changed.** Blocks in a Collection list section (Featured collections) were named by the
handle ("mousepads", or "Collection 1" for dashed handles). They now read the collection's real
title from the store ("Mousepads"), the same way footer Menu blocks read menu names. While the
collections load, or when a handle matches no collection, the block reads "Collection N".

- `lib/customize-store-menus.ts`: the shared store load also reads `api.collections.list()`
  (handle + title; its own catch, so a failure never hides menus). `storeItemName` names
  `CollectionList` / `handles` items by title.
- `lib/customize-item-blocks.ts`: a summary that is only the list's word for an empty item
  ("Collection") is numbered ("Collection 2") rather than repeated on every row.
- `packages/blocks/src/sections/library.tsx`: the list summary no longer returns the handle.

**Tests.** `apps/admin/src/lib/customize-store-menus.test.ts` (new), `customize-item-blocks.test.ts`.

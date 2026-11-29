# Menu editor in Shopify's layout (30 Nov 2026)

Content → Menus → one menu now works like Shopify's menu page (captured from
admin.shopify.com, read-only, nothing saved there).

## What changed

- **Layout**: one centred column (52rem): header with Delete menu, a Name card ("Handle: x"
  under the field), then the Menu items card. The side Preview and Name-and-handle cards are gone.
- **Tree**: every item is its own bordered card with a 0.25rem gap; children step in 3rem
  (`MENU_INDENT_REM` 2 → 3) with Shopify's connecting lines; edit and bin icons show on hover
  (always on screens under 64rem). Every parent starts **collapsed** on load; a closed parent
  with broken links inside shows "Broken link inside" instead of opening.
- **Add / edit**: no dialog. "Add menu item" (and "Add menu item to **Shop**" at the end of an
  open parent) inserts the item in place, open in the inline editor: Label and Link side by side,
  a tick (Done) and a bin. Clicking a row's label or the pencil opens the same editor. Several
  can be open at once. Done refuses an empty label, no link or a bad address (inline messages).
  Save refuses while any item is half filled and opens those items.
- **Link picker** (`link-picker.tsx`, `link-picker-list.tsx`, `picker-entries.ts`,
  `link-sources.ts`): "Search or paste link". Focus opens "Online store": Home page, Search,
  Collections, Products, Pages, Blogs, Blog posts, Policies. Categories drill in with Back and
  "N results", search inside the category (products search the server, 200ms pause), thumbnails
  for collections and products, All collections first. Typing at the top searches every
  category; a /path or domain shows "Link to …" and is kept on Enter or on leaving the field.
  Picking fills an empty label. The chosen link shows with its type icon and title.
- **Drag**: rows glide in 250ms `ease` (Shopify's dnd-kit timing); the slot becomes Shopify's
  drop line (0.125rem bar with a ring at its start, at the projected level); the lifted copy
  is the card at 90% opacity with a shadow and a count badge when it carries children.
- `SortableTree` (`packages/ui`, used only by menus) draws no row surface of its own now; rows
  draw their cards. New prop `startCollapsed`.
- The broken-link check skips half-filled items, so it never fails (that failure used to mark
  the Name field red).
- Removed `menu-item-dialog.tsx` and `destination-picker.tsx`.
- Copy: `data/menu-editor.ts` with Hindi `data/hi/menu-editor.ts`.

## Not matched

- Collection "Filter collection with tags (optional)" field: needs a new stored field on menu
  items (no migration in this change).
- Picker rows "Customer accounts" (Orders, Profile) and "Apps", and "All products" under
  Products: no matching link types in Koomerce yet.
- Shopify's Duplicate and More actions header buttons.
- The drop settle animation stays the shared 200ms ease-out (rows sliding use 250ms ease).

## Check

Open a menu on localhost: add an item, pick Collections → a collection, see the label fill,
tick, drag it right under the item above, Discard.

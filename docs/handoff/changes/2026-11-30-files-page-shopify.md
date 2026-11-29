# Files page in Shopify's layout (30 Nov 2026)

Owner: "copy file completely". Content › Files now follows Shopify's Files page (captured
30 Nov from the Waimers Shopify admin), in our colours and card style.

## List page (`components/media/media-library.tsx`)

- Header: ⋯ (Upload from URL, Storage), New folder, Upload files.
- Left card: folder tree, "Files" at the top with each folder under it (count, ⋯ rename / delete).
  Replaces the old folder chip bar (`media-folder-bar.tsx` removed).
- The list is the shared `ResourceTable` (`media-file-table.tsx`): File name (preview + name,
  extension in grey, "Optimising" under a fresh upload), Alt text (edited in place), Date added,
  Size, References ("2 places" with a popover listing them, read on open), Type (hidden by
  default). Columns menu, sort menu, Filter (File size, Used in, Alt text), pager.
- Row hover icons: Replace (images, from a link through `media.replaceFromUrl`) and Copy link;
  the ⋯ menu keeps Edit alt text, Move to folder, Edit image, Delete.
- Ticking rows turns the header into the bulk bar: Move to (many files at once) and Delete.
- List is the default; Grid stays as a layout switch next to the type views.
- Drop files anywhere on the page to upload (`media-page-drop.tsx`); uploads in progress show in
  their own card above the list.

## File page (`media-file-page.tsx`)

The file large on a dotted canvas, Links below; on the right an Information card (Name, now
editable; Alt text; Details; Added; Used in) and tool cards (Crop and adjust, Make poster).

## API

`media.list` gained `sort: 'nameDesc' | 'smallest'` and `alt: 'with' | 'without'`
(`packages/core/src/media/service.ts`). No migration.

## Not matched

- Shopify's saved views (Tenz Mouse, …): we have the type views (All / Images / Videos / Documents).
- Nested folders: our folders are one level.
- Replace by uploading a new file: ours replaces from an https link, images only.
- Shopify's image tools (Resize, Draw, Colour background, Generate, focal point) and AI alt text
  suggestion: we have Crop and adjust and the video poster only.
- "Updated" column: the list has no updated date.

Copy: `data/files-page.ts`, Hindi in `data/hi/files-page.ts`.

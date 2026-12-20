# Download theme file and Upload theme

On dev, no migration. A theme made here can now move to another store (or from a computer to the
live shop) as one zip, as Shopify's "Download theme file" and "Upload zip file" do.

- **Themes page**: the ⋯ menu's "Download theme settings" (a JSON nobody could upload) is now
  **Download theme file**. **Add theme → Upload zip file** takes Shopify's zip and ours.
- **After uploading ours** you land on `/online-store/themes/<id>/uploaded`: "Before you publish"
  with what this store lacks. It is worked out on each visit, so it gets shorter.

## Where the code lives

- `packages/core/src/theme-file/`: `format.ts` (manifest and schemas, browser safe, exported as
  `@commerce/core/theme-file`), `export.ts`, `read.ts` (the untrusted zip, no database),
  `upload.ts`, `needs.ts`.
- API: `themes.download`, `themes.checkNeeds` (online store read). Uploading stays
  `themes.import.shopify` (online store write); `report` is null for our own zip.
- The zip is recognised by `koomerce-theme.json`, always its first entry. Same unpacking limits as
  a Shopify zip (`theme-import/archive.ts`). Anything unexpected refuses the whole file. Bump
  `THEME_FILE_VERSION` when the layout changes in a way an older reader would get wrong.
- Links to a theme's own files (`/theme-assets/<theme id>/...`) are written as
  `/theme-assets/this-theme/` and get the new id on upload.

## What does not travel

Menus, products, collections, blogs, pages and which template each uses, installed apps and their
settings, reviews, policies, custom fields, version history, saved "My sections", the theme's
picture, and the picture and video files themselves (only their addresses).

## Known, not changed

**Duplicate** keeps `/theme-assets/` links pointing at the theme it was copied from, so deleting
the original breaks those pictures in the copy. Download theme file writes them correctly.

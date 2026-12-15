# Theme editor: "Connect dynamic source" as Shopify's popover (13 Dec)

## What changed
- The picker is a compact popover beside the field (shadcn Popover + Command), opened from the
  field's database button or from a connected chip, no longer a centred modal.
- Order: the page's own resource first (product template: Product fields, then Product
  metafields; collection template: Collection, then Collection metafields), then Store.
- Content type entries (metaobjects, e.g. the category types a Shopify import brings in) are no
  longer listed by default; they show when searched for, or when one is the connected source. A
  line under the list says so. Search covers everything.
- Each row shows a preview of its real value (store name, the previewed product's title, a
  metafield's text, a tiny picture for file sources), loaded for the first 60 rows shown.
- Only sources whose type fits the setting are listed (unchanged rule, `optionsFor`).
- Keyboard: ↑ ↓ and Enter through cmdk; Esc or a click outside closes.

## Not done
- Page and blog article templates have no resource sources in the catalog yet (the catalog has
  product, collection, store and metaobjects only), so those templates list Store first.
- Metaobject entries reached through a metafield reference on the current resource are not
  offered: the catalog leaves reference metafields out (they cannot be shown as a value).
- Metaobject templates do not exist, so "on that metaobject's own template" does not apply yet.

## Files
- `apps/admin/src/components/themes/customize/dynamic-source-picker.tsx` (rewritten),
  `dynamic-source-field.tsx`, `dynamic-source-chip.tsx`; `dynamic-source-picker-group.tsx` removed.
- `apps/admin/src/lib/dynamic-source-groups.ts` (`pickerGroups`, `hasHiddenEntries`; the old
  folding-section helpers removed), `lib/dynamic-sources.ts` (`sourcePreview`).
- Copy: `apps/admin/src/data/dynamic-sources.ts` + Hindi.

## Checks
- Admin typecheck clean; `dynamic-source-groups.test.ts` (rewritten) and `i18n.test.ts` pass.
  Not checked in the browser by me.

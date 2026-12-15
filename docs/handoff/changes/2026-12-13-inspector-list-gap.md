# Inspector: gap after a list field's buttons (13 Dec)

The section inspector's own fields and the folded rows (Layout / Spacing / Style / Advanced)
were two siblings inside Puck's tabpanel div, so the form's `gap-3.5` never reached them and
the last field (a list's "Add item" / "Use store content" row, e.g. Header search collections,
Announcement bar social links) touched the first folded row's line. `InspectorFields` now wraps
both in one `flex flex-col gap-3.5` column, fixing it for every section in one place.

File: `apps/admin/src/components/themes/customize/inspector-fields.tsx`.
Checks: `inspector-fields.test.tsx` passes, biome clean. Not checked in the browser by me.

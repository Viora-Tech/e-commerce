# Public form page: dropdowns drawn properly

**What:** On `/forms/<slug>` the dropdowns (e.g. Wireless Technology on the WPC form) showed a box
inside a box, a white border and the arrow at the bottom left.

**Why:** the checkout input classes went on NativeSelect's wrapper `div`, so the inner `<select>`
kept its own styles; and the storefront's Tailwind never scanned `packages/ui`, so NativeSelect's
own classes (arrow `absolute right-2.5`, `appearance-none`, ...) were missing from the shop CSS.

**Fix:** `custom-form-field.tsx` styles the inner select through `data-slot` (same way as the
Returns reason dropdown); `globals.css` adds `@source` for `packages/ui/.../native-select.tsx` only.
This also fixes the arrow on the other shop dropdowns that use NativeSelect (Returns, affiliate
portal).

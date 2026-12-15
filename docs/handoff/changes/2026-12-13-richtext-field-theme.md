# Rich-text field follows the admin theme

**What changed.** The Text (rich-text) field in the theme editor's right panel was white with dark
text in dark mode. Its box now matches our Input: same fill (`bg-input-surface`), hairline
(`border-input`), radius, shadow, hover and focus ring, in light and dark. Puck's own Tiptap editor
and its B/I/U menu paint with Puck tokens (`--puck-color-surface` is white by default), so the box
points those tokens at admin colours: transparent editor fill, muted menu strip, muted toolbar
icons, foreground on hover, accent when active. The editor's own border is dropped because the
box draws it.

**Where.** `apps/admin/src/components/themes/customize/customize-richtext-field.tsx` (the shared
wrapper for every `richtext` and `custom` field, so every place is fixed).

**Check.** Customize > any section with a Text field, light and dark mode.

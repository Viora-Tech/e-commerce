# Editor small fixes (18 Dec)

Four theme-editor problems testers found today, fixed on `dev`.

1. **Text block "Paragraph size" showed single letters.** The right panel drew every plain
   `radio` field as a segmented control, however many options; the Text block's 18 looks were
   squeezed to "N T S L…". New rule `segmentsFit` (`apps/admin/src/lib/customize-segments.ts`):
   when the labels would be cut even on a full-width row, `CustomizeRadioField` draws a select
   (the same `CustomizeSelectField` as the Heading's size). Short lists and alignment icons stay
   segments. Other long segment lists (column ratios, button style, heading look) follow the same rule.
2. **Video "Show controls" did nothing for YouTube/Vimeo.** `KitVideo` passed `controls` only to
   `<video>`. Now `VideoEmbed` and `videoEmbedUrl` take it and add `controls=0/1`
   (left out on blocks saved before the setting). Vimeo addresses always carry `dnt=1`; YouTube
   already used `youtube-nocookie.com`.
3. **Create template: "QA Empty" read "Saved as page.qa empty" and Create was silently off.** The
   name was only lowercased; the server takes `[a-z0-9-]`. The dialog now turns the name into its
   address (`page.qa-empty`), sends that, and says under the field why Create is off: "Use at
   least one letter or number." or "A template with that name already exists." (checked against
   the theme's alternates on the client).
4. **"Home page" stayed English.** Hindi overlays are looked up by the exact English object; the
   template names were registered as `templates.names`, but the picker and Layers title read
   `useCopy(customizeContent.templates)`, which had no overlay. New
   `apps/admin/src/data/hi/customize-editor.ts` covers `templates`, `createDialog`, `toolbar`,
   `link` and the product / collection / icon / collection-card pickers, plus their nested groups
   that are read on their own (`templates.names`, `createDialog.defaultOf`, `toolbar.formatting`).

Tests: `customize-segments.test.ts`, `template-dialogs.test.tsx`, `i18n.test.ts`,
`template-picker.test.tsx`, `inspector-fields.test.tsx` (admin); `video-embed.test.tsx` (blocks).
Not checked in the browser.

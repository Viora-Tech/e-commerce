# GST invoices Settings: a home with five cards, each group on its own page

Committed straight on `dev` (owner-approved plan, 4 Dec 2026). No migration.

## What changed

- `/apps/gst-invoices/settings` is now a Settings home: five separate cards (Business details,
  Invoice design, Documents, Numbering, Issuing & exports), each with a one-line summary of what
  is set now and an **Edit** button. Code: `apps/admin/src/components/apps/gst-invoices/settings-home.tsx`
  (`summaries()` builds the lines).
- Each card opens `/apps/gst-invoices/settings/<section>` (`business`, `design`, `documents`,
  `numbering`, `issuing`), one manifest page `settings/[section]` in
  `packages/plugin-gst-invoices/src/plugin.ts` (no nav label, so the sidebar still shows only
  Settings) rendered by `settings-section-page.tsx`. An unknown section is a 404.
- Every sub-page has a back link to Settings, the same save bar, and saves the whole settings
  object as before. Load/save/dirty state moved from the old `settings-editor.tsx` into
  `use-gst-settings.ts` (`useGstSettings`, `validateSettings`).
- Live PDF preview (SplitPane + PdfPreview) only on Invoice design and Documents; the other three
  are one column, 50rem wide (the width other app pages use).
- Documents now also holds the invoice text (terms, notes, footer), moved out of `issuing-group.tsx`
  into `text-group.tsx`.
- "More options" (`more-options.tsx`, shadcn Collapsible): in Numbering, each series' Document,
  Used for and "Last number from your previous system" (a caption beside the series name says
  the document and rule); in Issuing & exports, Barcode shows and the LUT number and year (LUT
  only when exporting under LUT). It opens by itself when a field inside has an error.
- `editor-group.tsx` is now a plain card (title, line, fields), no longer an accordion.
- Copy: `apps/admin/src/data/gst-settings-pages.ts`, Hindi in `data/hi/gst-settings-pages.ts`.
- Merchant guide `money-and-gst/gst-invoices.mdx` set-up steps now name the cards.

## Tests

- No new tests. Ran admin `tsc --noEmit`, `src/lib/i18n.test.ts`, biome on touched files and
  `bun run lint:components`.

## Left to do / for the owner to check

- On localhost: open Apps, GST invoices, Settings; check each card's summary and Edit, save on
  each sub-page, the preview on Invoice design and Documents, and the More options folds.
- Links elsewhere (queue's "Change when orders join", Taxes numbering card, Documents templates)
  still open the Settings home, not a sub-page. Say if any should go straight to a card's page.

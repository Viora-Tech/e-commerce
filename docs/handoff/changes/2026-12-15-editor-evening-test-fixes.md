# Editor: fixes from testing batches 9 and 10

- **"Unsaved changes" on a theme nobody touched.** Opening Customize gave the Menu block `head: []`
  and `foot: []`, which the saved block has no entry for, so a draft was written on load.
  `withoutComputed` (used only to compare two copies) now reads an empty list as no list. Drafts
  already written this way stop counting as changes; no data is changed.
- **Preview bar** said "Only you can see this theme"; a preview link can be shared, so it now says
  only people with the link see it.

Tests: `template-cover.test.ts`, `computed-props.test.ts`, `use-template-drafts.test.ts`.

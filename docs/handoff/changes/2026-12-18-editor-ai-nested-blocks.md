# Editor AI: blocks inside sections (18 Dec)

**Bug:** Rewrite and every AI ask on a selected block failed for blocks nested in a section or
Group. The AI answered "Nothing is selected… can't find a block called Text".

**Root cause:** `apps/admin/src/lib/theme-outline.ts` sent our own (native) sections with
`blocks: []`, so a Text inside a Group never reached the AI. Puck's selected id was then a
block id that matched no section, so `selectedSectionId` came out `null`. And
`theme-edit-apply.ts` only looked in `props.blocks[i].settings` (imported Liquid blocks), so an
edit on a slot block could not be applied.

**Fix:**
- Outline: native sections list every block in their slot props at any depth (flat, nested ones
  after their parent), with id, type, label and their simple settings (text, richtext, links,
  numbers, choices; object blobs and images-as-data left out). Same `maxBlocks` limit; the
  selected block is kept even past it.
- New `selectedBlockId` in the outline schema (`packages/ai/src/assistant/theme-outline.ts`):
  when a nested block is selected, `selectedSectionId` names the section holding it and
  `selectedBlockId` the block. The prompt carries it and tells the model "the selected block"
  means `selectedBlockId`.
- Apply: a block id not found in Liquid blocks is looked up in slot items (`{ type, props }`) at
  any depth and its props changed, other props kept.

**Tests:** `apps/admin/src/lib/theme-outline.test.ts`, `theme-edit-apply.test.ts`,
`packages/ai/test/theme-outline.test.ts` (nested Text block outline, selection and apply).

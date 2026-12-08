# Ask AI answers show plain text only, no data block

**7 December 2026, on `dev`.** Owner approved (6 Dec: "this is waste and extra"). No migration.

Under every Ask AI answer (admin top bar, the AI assistant panel) there was a data block: a table
card ("Table: collections · 40 rows") with a small chart, status chips, the snapshot / live note
and an "Open as report" button, then "Data used" and "Show query". It is gone. An answer now shows
the "Checked N things" line, the answer text with its page chips, change cards and follow-ups.

How answers are worked out, the model prompts, the API stream (`source.table`, `facts`, `inputs`,
`shared`) and the `useAssistant` hook are unchanged.

## Changes

- `apps/admin/src/components/assistant/assistant-turn.tsx`: no longer renders the table cards,
  "Data used" or "Show query". JSDoc updated.
- Deleted (used only by that block): `answer-table-card.tsx`, `answer-chart.tsx`,
  `answer-chart-plot.tsx`, `table-status-chips.tsx`, `assistant-sources.tsx`,
  `assistant-query.tsx` in `apps/admin/src/components/assistant/`.
- `apps/admin/src/lib/assistant-ui.ts`: `statusFilters`, `insightOf` and the `Insight` type
  removed (only the deleted components used them); their tests removed from
  `assistant-ui.test.ts`.
- `apps/admin/src/data/assistant.ts` and `data/hi/assistant.ts`: removed `panel.sources`,
  `panel.sourcesHide`, `panel.shared`, and the `insight`, `table` and `query` groups.

## Left as is

- `apps/admin/src/lib/answer-report.ts` and the Reports › AI answer page
  (`/analytics/reports/answer`) stay: the page still reads a snapshot saved earlier in this tab.
  `stashAnswer`, `snapshotOf` and `openAsReportHref` now have no caller outside their test. Remove
  them and the page later if the owner does not want "Open as report" back.
- The "AI answer" copy in `data/analytics.ts` (the answer report page) stays.

## Checks

- `bunx biome check` on the touched files: clean.
- `bun run lint:components`: nothing reported for the touched files.
- `bunx vitest run src/lib/assistant-ui.test.ts src/lib/answer-report.test.ts src/lib/i18n.test.ts`
  in `apps/admin`: all passed.

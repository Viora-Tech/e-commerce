# Ask AI uses Beautiful UI components (5 Dec 2026)

**Owner:** "use as much as possible components of Beautiful UI" in the admin Ask AI panel.
Source: https://www.beautifului.dev/ (MIT), credited in `THIRD_PARTY_NOTICES.md`. Their code is
dark-only with sample data and their own atoms; it was rebuilt on our shadcn tokens (light and
dark), rem sizes and Tailwind. No new packages. Answer logic and numbers (6e5a18a29) untouched:
no API or prompt change.

## What changed (all in `apps/admin/src/components/assistant`)

| Beautiful UI | Where |
| --- | --- |
| Loading State (Dots) | `assistant-loading.tsx`: 3×3 dot wave, shimmering status, elapsed seconds, until the first words |
| Thinking (Steps) | `assistant-thinking.tsx`: "Checked N things" above each answer, one plain-words line per tool call (spinner → tick), open while working, folded once words arrive |
| Streaming Text | `assistant-answer.tsx`: new words blur in; inline chips to the pages behind the numbers (Orders, Analytics, Reports, Inventory, Products, Collections, Abandoned checkouts). `answer-follow-ups.tsx`: 2 or 3 follow-ups per answer, tap sends |
| Recommendation Card | `action-card.tsx`: "Want me to do this?", the change, undo note, Not now / Edit / Accept ("Apply N changes" for bulk). No confidence line (we have none). Approvals flow keeps Reject / Approve |
| Diff Table | `action-diff.tsx`: "Proposed changes · N changes" bar, changed rows tinted, old value red and struck, new value green |
| Filter Table | `answer-table-card.tsx` + `table-status-chips.tsx`: All + one chip per status with counts when the table has a `…status` column |
| Insight Cards | `answer-chart.tsx`: headline number (total for money/counts over time, latest for rates, leading bar by category) over the existing recharts chart |
| Prompt Bar | `assistant-composer.tsx`: rounded field, text on top, mic + square send below. `dictation-button.tsx`: browser SpeechRecognition, hidden when unsupported (en-IN / hi-IN by admin language) |
| Chat | `assistant-turn.tsx`: soft user bubble on the right, reply on the left with its Thinking line |

Not used: Approval Card (the assistant has no structured clarifying-question path; it asks in
plain text, for example "all glass pads or only the active ones?"; a `askChoice` tool event would
be needed first), Tool Chips, Task Rows, Context Cards, Records Table, Sidebar Nav, Search,
Flowchart, Code Block, Fine-tune Card, Selection Actions, Agent Screen.

## Supporting pieces

- `apps/admin/src/lib/assistant-ui.ts` (pure): tool → step label, tool → page chip, follow-ups per
  tool (no repeats of anything asked), status filter counts, insight headline. Tests in
  `assistant-ui.test.ts`.
- Follow-ups are derived per tool from copy (`assistantContent.followUps.byTool`), not written by
  the model, so they cost nothing and are always plain words.
- Copy: `data/assistant.ts` (`thinking`, `links`, `followUps`, `insight`, new `panel`, `table`,
  `card` keys) with Hindi in `data/hi/assistant.ts`.
- Keyframes `pixel-on`, `shimmer-text`, `blur-in`, `fade-up` in `packages/ui/src/styles.css`
  `@theme`; every use has `motion-reduce:animate-none`.
- Icons `Mic` and `CornerDownRight` added to `packages/ui/src/icons.tsx` (Hugeicons free).

## Checks

`bunx vitest run src/lib/assistant-ui.test.ts src/lib/ai-answer.test.ts src/lib/i18n.test.ts`
(apps/admin) pass; admin typecheck passes; biome and `lint:components` clean for the touched
files. Checked on localhost:3200 (dark): loader, Thinking, source chips, status chips filter,
insight card, follow-ups, recommendation card with diff (cancelled with Not now).

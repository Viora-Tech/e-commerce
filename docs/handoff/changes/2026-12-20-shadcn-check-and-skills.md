# shadcn check and coding skills (20 Dec 2026)

Why: agents kept writing plain HTML controls (the tick box on the contract signing page, for one)
because no rule said to use shadcn and nothing checked it.

- `bun run lint:shadcn` (`scripts/check-plain-elements.ts`): fails on a new plain control in the
  admin, and on a new plain tick box, radio or select in the shop. Part of `bun run lint` and
  `check:changed`, before `lint:components`, which still fails on 211 older errors.
- The 585 older controls are listed in `scripts/plain-elements-baseline.json` and stay for now.
- `CLAUDE.md`: use shadcn, check the docs first, and which skill to open for which job.
- Added skills `shadcn`, `supabase-postgres-best-practices`, `source-driven-development`,
  `differential-review` and `web-design-guidelines`, shortened and with our rules on top.
- Removed the 13 "taste" design skills from `.claude/skills` and `.agents/skills`.

No app code changed.

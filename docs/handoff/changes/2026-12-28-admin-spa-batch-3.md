# Admin SPA batch 3: the last pages leave "Next server page in the loader" (28 Dec 2026)

Branch `rust-move` only; the live admin is unchanged.

## What moved

The last 44 SPA routes now read through TanStack Query (query options in `src/lib/*-queries.ts`,
page components in `src/pages/*`), like batches 1 and 2:

- **Content** (18): hub, blog posts (list, new, edit, manage blogs), files (library, one file,
  storage), menus (list, one menu, URL redirects), content types (list, new, blank, entries,
  new entry, entry, definition). `src/lib/content-queries.ts`.
- **Sales channels** (16): Agentic (overview, controls, knowledge, readiness), Inbox (home,
  agent, practice, conversations, knowledge, quick replies, settings), Social (redirect to Meta,
  channel page with the old-link redirects, Meta ads, campaigns, one campaign).
  `src/lib/sales-channels-queries.ts`.
- **Platform console** (5): overview, stores, one store, users, audit log. New layout route
  `src/routes/platform.ts` asks `platform.whoami` (else "Page not found") and draws PlatformFrame
  (`src/shell/platform-layout.tsx`). `src/lib/platform-queries.ts`.
- **Home**, **store picker**, **checkout editor**, **dev editor playground** (not found in a
  production build) and **accept invitation**. `src/lib/home-queries.ts`.

`docs/generated-routes.json` is now empty (`moved: []`, `linked: []`) and the checklist shows all
219 pages moved. The dev email previews were already hand-written routes on `devEmails.list` /
`devEmails.render` (API-rendered HTML in an iframe `srcdoc`; NOT_FOUND in production); the
generator listed them as "linked" only because it checked the Next page's imports before
checking for a hand-written route. It now skips pages a hand-written route serves.

## Shared components (one copy of each screen)

Where a Next page drew JSX itself, the JSX moved into `apps/admin` components used by both:
`components/platform/platform-{overview,stores,store,users,audit}-view.tsx`,
`components/inbox/inbox-gate.tsx` (not installed / could not load / page body around an Inbox
page), `components/media/file-storage-view.tsx` (with `files-settings.tsx` moved next to it from
the app folder), `components/invitations/accept-invitation-view.tsx`, and `lib/inbox-days.ts`.
The Next pages now call these; their output is unchanged.

## Behaviour differences from Next

- Store picker: lists the stores the shell query read (cached up to 60 s) instead of a fresh
  `listOrganizations` call.
- Menu detail: a NOT_FOUND from `navigation.get` shows "not found" (Next: only a malformed id did).
- Platform list pages re-read when their address changes (loader deps); the filter form is still a
  plain GET form, so submitting it reloads the SPA page.
- Inbox home: if the home's second read fails with "not installed" (the settings read having
  passed), it shows "Install Inbox" rather than "Could not load".

## Checks

SPA and Next admin type checks (tsc 7), `bun run build` in apps/admin-spa, biome on the changed
files, `lint:shadcn`, `lint:components` (nothing in touched files), `gen-server-routes.ts`,
`checklist.ts`. No browser run.

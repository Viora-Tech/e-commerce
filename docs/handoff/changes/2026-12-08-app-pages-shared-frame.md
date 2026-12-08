# Snapmint, ShipGlobal and EMI pages in the Loyalty/Affiliates app frame

**8 December 2026, on `dev`.** Owner approved ("start now"). No migration. Not pushed.

The owner said the ShipGlobal, Snapmint and EMI app pages each grew their own layout. They now use
the frame of Loyalty, Essential and Affiliates: the app frame bar and sidebar tabs (`AppShell`), the
centred `max-w-[50rem]` column (`max-w-[64rem]` with a side column when there are side cards, as in
the Affiliates program editor), `PageHeader` with title and summary, separate cards with gaps, and
setup shown as Loyalty's setup bar. Same fields, settings and help text; no new features.

## Shared pieces (components/apps/shared)

- `app-setup-bar.tsx` (`AppSetupBar`): the Loyalty setup bar made generic: steps in a row with
  ticks, then the current step's title, help, note and its one button.
- `app-overview-page.tsx` (`AppOverviewPage`): a connection app's Overview in the frame. Header
  chips (Connected / Connected ✓ tested, Sandbox/Live) when connected; otherwise the page's setup
  bar with the single Connect button; then the list cards.
- `overview-list-card.tsx`: the list card moved out of `ProviderOverviewPage` (which now uses it;
  `OverviewList` is still exported from there too).
- `courier-setup-bar.tsx`: a courier's 3-step guide (`CourierGuideCopy`) drawn as the setup bar.
- `ProviderConnectPage` gets `framed`: no back link or logo header (the frame bar has the app), the
  guide on top, then the connected alert, the form card, `below`, and `aside` in a right column.
  `ExportCourierConnectPage` passes `framed` through and swaps the guide for `CourierSetupBar`.
  Other apps are unchanged (they don't pass `framed`).
- Registry `ownSetup` (pages with their own setup bar): `AppShell` then leaves out its "Needs
  setup" banner, so the call to action shows once. The error banner still shows.

## Per app

- **Snapmint** (`/apps/snapmint`, `/apps/snapmint/connect`): Connect is no longer a `fullPages`
  page; it renders inside the app frame with the sidebar tabs. Overview: frame banner + "Connect
  your account" card replaced by one setup bar with one Connect button. Connect: the steps column
  became the setup bar at the top; the form card (Sandbox/Live, the three keys, Test connection);
  "What to send Snapmint" (webhook URL with copy button, server IP help) is its own card
  (`connect-setup-fields.tsx` renamed `connect-setup-card.tsx`); then the extra-charge card.
- **ShipGlobal** (`/apps/shipglobal`, `/apps/shipglobal/connect`): same Overview change. Connect:
  setup bar on top (the "no test mode" warning always shows), form card on the left, the
  Connection / What it connects / Help cards in the right column.
- **EMI & pay later** (`/apps/emi-pay-later`): 50rem column; the status line is an `Alert`
  (success when live, neutral when off, warning otherwise) like Affiliates' paused alert; the one
  big card split into four cards using the titles already in `data/emi.ts`: Product pages, Who
  gives the EMI, Lowest price, Preview.

Copy: `appsContent.setupSteps` (the setup bar's accessible name), Hindi in `data/hi/apps.ts`.

Not checked: admin typecheck (OOM rule) and a browser look (the admin dev server on 3200 was not
running). Biome and `lint:components` are clean on the touched files.

# Guardrail sweeps: real causes fixed (19 Dec 2026)

Every sweep in `scripts/sweeps` was run on its own against dev and against the released commit
`13dbf0562`. On dev directly, not released. No migration, no visible change meant.

**One production setting to know about.** `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `_SECRET` were read by
the code but never passed to the containers, so setting them on the server did nothing. The compose
file and `env.production.example` now pass them. The older `GSC_GOOGLE_*` names still work.

**What moved**

- Shipway's rate card: `packages/shipping-shipway/src/rate-card.ts` (`ShipwayRateCard`, `rateOptions`).
- Wallet procedures: `packages/api/src/routers/shipments-wallets.ts` (same `shipments.*` paths).
- GST queue order checks: `packages/plugin-gst-invoices/src/queue-order-checks.ts`, re-exported by `queue.ts`.
- Social's select: `apps/admin/src/components/apps/shared/choice-select.tsx`; Affiliates wraps it at full width.
- Exports nobody imports are private now, and eight with no use at all are deleted.
- Social app errors and `TooComplex` extend `CommerceError`.
- The name "Koomerce" comes from `siteConfig` in admin copy, notes and GST messages. Order timeline
  notes are still stored as plain text, so old notes keep the old wording after a rename.
- Allow-list rows whose code is fixed or gone were removed. None were added.

**Left on purpose:** exports used only by tests, and the handlers in `mobile-auth.ts` and
`account-sidebar.ts`, which act on the caller's own session and need no store permission. Both need
allow-list rows, which is the owner's decision. File size, hex colours, type sizes, storefront
margins and direct database reads are older than the release and still listed by their sweeps.

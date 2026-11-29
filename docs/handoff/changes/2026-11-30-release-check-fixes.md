# Release check fixes (30 Nov 2026)

The full test run before the 30 Nov release found:

- `service-layer.audit`: `routers/customer-notes.ts` queried tables itself. The query moved to
  `packages/api/src/services/customer-note.service.ts` (`addCustomerNote`); the router is thin.
- `mcp-action-catalogue`: the `social` and `cartUpsell` router namespaces had no API area. Both
  are `marketing` in `packages/api/src/mcp/action-areas.ts`.
- `cross-store-leak`: coverage fell to 0.605 (floor 0.62) because the Cart drawer app's
  procedures refused "install first". The test store now has `cart-upsell` installed and
  `cartUpsell` ids map to `cart_drawer`. No leak findings before or after.
- `dashboard-sql-parity` failed only inside the full run (known flake); it passes alone.
- `packages/queue` failed only because the local Dragonfly container was stopped.

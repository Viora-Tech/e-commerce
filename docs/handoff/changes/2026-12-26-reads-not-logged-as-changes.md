# Reads no longer logged as changes (26 Dec 2026)

37 read-only admin calls wrote a `store_activity` row on every call because the action catalogue
did not list them as reads. They are now in `READ_PATHS` (`packages/api/src/mcp/action-catalogue.ts`),
so they write no activity row, never wait in Approvals, and MCP lists them as reads.

The worst was `store.serverConfig`, called on every admin page load; `reviews.widgets` ran on every
theme editor render. The full list is in the code comment.

Fixes #1927, #1930, #1932, #1937, #1940, #1941, #1946.

Rust (rust-move): the ports that copied the activity row for these calls (kit_routes_wave_orders.rs,
kit_writes_store.rs, kit_writes_upsell1.rs, kit_writes_apps9.rs/apps10.rs, purchaseOrders.soldLines)
must drop `record_change` and route them as reads once this reaches rust-move.

Known, not from this change: `test/mcp-action-catalogue.test.ts` "gives every router namespace an
area" fails on dev because `claimMessages` and `metaAds` have no MCP area.

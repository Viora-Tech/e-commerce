# Message charge per shipment in profit (2026-12-09)

Committed straight to `dev`. Profit now takes off a flat "message charge" for every shipment, covering the tracking WhatsApp/SMS messages couriers (Shiprocket, Delhivery, RapidShyp) bill. Owner's figure: ₹7 per shipment, editable.

- Setting (`store.apps.settings.core.profit`, JSON, no migration): `messagePerShipmentPaise`, int 0 to ₹1,000, default 700 (`DEFAULT_MESSAGE_PER_SHIPMENT_PAISE`, `packages/core/src/order/profit.ts`). Stores that never saved it read 700.
- Count: `parcelCost` (`order/profit-estimates.ts`) now returns `liveShipments`, the parcel's consignments that are not cancelled, the same `live` list the courier charge and insurance use. `computeOrderProfit` sums them and sets `messagesPaise = liveShipments × messagePerShipmentPaise`, taken off `profitPaise`. Nothing booked (only an estimated delivery) is 0 messages.
- `OrderProfit.messagesPaise` is new, next to `courierPaise`. `allocateProfit` spreads it with the other overheads (profit by product, product payback).
- Reports (`packages/api/src/services/reports/profit.ts`): no new column; `courierCost` ("delivery") now includes messages, as it already includes insurance, so the columns still add up to profit.
- Admin: Settings › Costs for profit has a "Messages per shipment" row (MessageSquare icon, hint in `settingsRowsContent.costs.messagesHint`) opening a card with one ₹ input, like "Delivery estimate". Copy `profitCostsContent.messages`, Hindi added. Order page Profit card shows a "Messages" line under Delivery when above ₹0. Settings skeleton rows for costs: 4 → 5.
- Docs: merchant guide `settings/costs.mdx` (new section) and `analytics/profit.mdx` (step 4).
- Tests: `profit.test.ts` (per live consignment, none booked → 0, custom value, default 700 for old settings), `profit-estimates.test.ts` (`liveShipments`, cancelled skipped), `profit-service.test.ts` DB-backed (default ₹7 once with a cancelled + live booking, custom ₹10 after save). The pure files passed; the DB-backed file was written but not run (no Postgres running locally): run `cd packages/core && bunx vitest run src/order/profit-service.test.ts` with the test DB up.

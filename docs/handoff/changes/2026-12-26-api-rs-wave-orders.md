# api-rs: orders and customers wave (unswept)

Branch rust-move only. Rust now answers 27 more admin calls, written and compiled but not swept yet:

- Messages staff send by hand, as an outbox row plus a timeline note: orders.sendOrderLink,
  orders.resendConfirmation, orders.resendConfirmationMany, orders.requestBalance,
  orders.sendPaymentReminder, orders.requestOnlinePayment, orders.notePaymentReminderChat.
- Draft pay links: orders.sendInvoice, orders.sendInvoices, orders.sendPaymentLink.
- WhatsApp click-to-chat details: orders.whatsappChat, customers.whatsappChat.
- Reads TS logs as changes, answered as writes with the activity row (as purchaseOrders.soldLines
  is): orders.sessions, orders.sameBoxChoices, orders.replacementCandidates,
  orders.checkoutDropOff, customerPrivacy.request, customerPrivacy.emailSuppression,
  preorders.campaigns.variants.
- orders.deleteOrder and orders.deleteTestOrders, with the full row purge.
- customers.signInAs, claimMessages.send, claimMessages.markRead,
  preorders.campaigns.delete, returns.approve, customerAccounts.removeApp.

Files:

- apps/api-rs/src/procs/kit_writes_wave_o1.rs and kit_writes_wave_o2.rs.
- apps/api-rs/src/procs/kit_routes_wave_orders.rs, which holds its own routes. It is chained in
  procs/mod.rs (`spec` and `call`) and in main.rs (`/api/rpc-ported`).
- Zod programs in_wo_*.json.
- Sweep sections `orders10`, `orders11` and `orders12` in apps/api-rs/tools/parity_writes.ts.

What still goes to TS, and why, is in apps/api-rs/docs/plan.md under "Orders and customers wave".

If TS stops logging customerPrivacy.request (#1921) or the other reads above (#1937), move them back to
read routes. Otherwise Rust would still write the activity row.

Round 2 (also unswept), in kit_writes_wave_o3.rs with sweep section `orders13`:

- orders.takeOver
- customerAccounts.saveApp
- preorders.campaigns.create and update

Everything left on TS in this area, and why, is listed in plan.md under the same heading.

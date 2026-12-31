# Error toast layout + courier panel fallback (31 Dec 2026)

Branch `feat/error-toast-courier-fallback`, two commits. Owner approved both ("do it").

## 1. Error toasts in the admin

What you see:

1. In an error toast only the icon and a short first line are red. The explanation under it is
   normal grey (muted) text.
2. A long error that came as one sentence block is split after its first sentence (if that
   sentence is up to 90 characters): that sentence is the red title, the rest goes under it. The
   words are not changed.
3. Buttons on an error toast (for example "Open Delhivery One", "Try again") sit on their own row
   under the text, lined up with the text.
4. A long error toast is wider (up to 26rem); short ones keep the old width. Phones keep the
   full-width toast.
5. An error with a button stays until you close it. Errors without a button still close by
   themselves.
6. Delhivery's low-wallet pickup refusal now reads, in English or Hindi:
   - title "Pickup not booked: Delhivery wallet is low"
   - text "The wallet has ₹81.32. Delhivery needs ₹500 before it takes a pickup from Koomerce.
     Top up the wallet and try again, or add this parcel to a pickup in Delhivery One (Orders →
     Ready to ship → Add to pickup). Delhivery One doesn't check the wallet."
   - button "Open Delhivery One". Pickups refused before (old wording) show the new text too.

Not changed: the full-screen editors' dark toasts keep their own look (Figma frame 35); they get
only the title split and the stay-open rule. Success, info and warning toasts are as before.

Code: look in `packages/ui/src/components/shadcn/sonner.tsx` (classes for `data-type=error`);
behaviour in `apps/admin/src/lib/error-toast.ts` (`installErrorToast` wraps sonner's shared
`toast.error`, installed by admin-frame, platform-frame and editor-toaster); Delhivery wording in
`shipping-delhivery/src/label-pickup.ts` and `create-shipment/pickup-refusal-toast.ts`, copy in
`data/create-shipment.ts` (+ `data/hi/`).

## 2. Send to courier panel when booking fails

What you see:

1. New switch in Settings › Shipping: "Send to courier panel when booking fails". **Off by
   default** (Shipway's part is read from its docs, not tried live).
2. With it on, when Shipway, Shiprocket or RapidShyp turns a booking down, the order is left in
   that courier's panel, not booked, with the box size and weight picked. The error toast then
   says "Order sent to Shipway, book it there" (or Shiprocket / RapidShyp), the courier's reason
   under it, and a button "Open Shipway" that opens the panel.
3. Booking the same order again from Koomerce uses that waiting order; no second copy is made.
4. Cancelling the order in Koomerce takes the waiting order back from the courier (the existing
   pending-order clean-up job; Shipway now has a cancel for it too).

Per courier:

| Courier | What happens | Why |
| --- | --- | --- |
| Shiprocket | The order made before the AWB step stays as "New"; remembered | Shiprocket makes the order first, then the AWB |
| RapidShyp | A refused courier no longer cancels the order just made; remembered with its shipment id. The wrapper's "no courier assigned" order is remembered too | `create_order` / wrapper make the order first |
| Shipway | An order Shipway saved without an AWB is remembered. An order Shipway refused outright is sent again without the pickup warehouse and carrier (GUESS: Shipway's plain order push) | `v2orders` with `warehouse_id` books; without it, order only |
| ShipGlobal | Nothing new | It already keeps its saved, unpaid order and continues it next time (`courier_saved_order`) |
| Delhivery, Blue Dart, DTDC, Ekart, Xpressbees, Shadowfax, India Post, DHL, FedEx | Nothing | Their create call gives a waybill at once; no unbooked order exists |

Only a whole-order booking (or the order's only parcel) leaves an order behind, since only those
bookings look for it again. A timeout or outage leaves nothing (the courier may have booked).

Code: `CreateShipmentInput.keepUnbookedOnFailure`, `CourierError.held`, `isCourierRefusal` /
`heldRefusal` in `@commerce/shipping`; adapters above; core `shipping/held-order.ts`
(`rememberHeldOrder`: a `courier_order` row `pushed`, written beside the rolled-back booking) from
`bookWithMemory`; API sends `heldOrderRef` with the error; admin
`create-shipment/held-order-toast.ts`. Rust api-rs hands the booking back to TS for these three
couriers while the switch is on (`courier_book.rs`); the Rust copies of the settings schema know
the new field. No migration.

## To check on live (after release, switch on)

- Shipway: one refused booking. Does the order show in Shipway's panel without an AWB and with the
  right box and weight? Does booking it again from Koomerce book that same order id?
- Shiprocket / RapidShyp: a refused booking leaves one order there; booking again gives no copy.

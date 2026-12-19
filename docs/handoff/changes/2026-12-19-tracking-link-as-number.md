# A courier link pasted as the tracking number is read, not saved as the AWB

**19 December 2026, on `dev`.** Owner approved. No migration.

Live order 2614 was saved with `https://app.rapidshyp.com/t/90775825781` as its AWB and courier
"manual": only the "Tracking link" box read an AWB from a link (see
`2026-12-08-awb-from-tracking-link.md`).

## Changes

- `packages/core/src/shipping/tracking-numbers.ts`: `resolveTracking({ trackingNumber, trackingUrl,
  courier })`, browser-safe, is now the one place that decides what the tracking fields mean. A number
  starting with `http://` or `https://` is a link: its AWB becomes the number and the link is kept,
  unless another link was given. `unreadableLink` is true when it holds no AWB. A rapidshyp.com link
  with no courier names `RapidShyp`; a courier typed or picked always wins. RapidShyp is not added to
  the `COURIERS` dropdown.
- `fulfilOrderLines`, `addTrackingToParcel` and `updateShipmentTracking` use it, and refuse an
  unreadable link ("This link has no tracking number in it. Enter the tracking number.").
- API: `orders.fulfil` and `orders.addTracking` look up the connected courier app from the link's
  courier too, so the AWB is saved under RapidShyp and its tracking poll follows it. The number
  inputs (`routers/tracking-input.ts`) take a link up to 500 characters; plain numbers stay at 60.
- Admin: pasting a link in "Tracking number" (Fulfil items, Add tracking, Create shipment, Edit
  tracking) shows the AWB there and the link in the link box, or the error under the number. A link
  typed by hand is read when leaving the box. Bulk "Mark as fulfilled" has no link box: the link
  stays in view and is read on submit; an unreadable one blocks the button.

## Not changed

- Rows already saved with a link as the AWB. Opening Edit tracking on one and saving it corrects the
  number, but Edit tracking never moves a shipment to another courier app, so a "manual" one stays
  untracked.
- Bulk "Mark as fulfilled" always has a courier chosen and, as before, does not look up a connected
  courier app.

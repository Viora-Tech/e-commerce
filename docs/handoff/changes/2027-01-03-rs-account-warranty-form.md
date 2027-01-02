# Rust account pages: the warranty claim form

**What changed.** The Rust storefront draws `/account/orders/<n>/warranty` on a Blocks theme
(`apps/storefront-rs/src/pages/render/account/forms.rs`, `warranty_html`). This is React's
`AccountWarrantyPage` (`WarrantyForm` with `ClaimFiles`, `ClaimLinks` and `SendBackFields`) inside
the account frame, byte-equal with its server render. `load_warranty` reads the same things the
page reads:
- the session shopper's own order and its address;
- `warrantyState`, through `warranty::cover`. Cover lines now carry the line id and the
  rule's "Ask for the serial number" (`warranty_rule.ask_serial`, or the store's
  `warranty.askSerial`). The cover also says whether it counts from the order day (no
  delivery day);
- the proof the shop wants (`warranty.proof.photos` / `.video`, now parsed into
  `warranty::Warranty`);
- `shopperClaimsClosed`, ported as `claims_closed`: blocked from claims, or at the shop's
  `warranty.limit` (claims not cancelled in the last `months` months);
- the saved addresses.

The shared send-back card (`send_back_html`) and the two address reads (`order_address`,
`saved_addresses`) now serve both the exchange and the claim forms. The exchange parity cases
still pass unchanged.

The form's state is `account/warranty_form.js`:
- which item (the serial card appears only for an item that asks for it);
- what is wrong, and the note;
- photos and video, links ("Paste a link instead", up to 3);
- the address and courier or self;
- after "Send claim", React's red marks and "Fill the N parts marked in red.".

Files go up the way `uploadClaimFile` sends them:
- small ones post to the existing `/account/claim-files` route;
- a video over the relay size (9 MB) gets an upload ticket from a new theme action
  `/theme-actions/claim-video` (`startClaimVideoAction`: the claim gate, type and size) and is
  PUT straight to storage.

The claim posts JSON to a new theme action `/theme-actions/warranty-request`. It is read with
`warrantyRequestInput` (`lib/return-request-body.ts`, shape only) and runs `submitWarrantyAction`,
which does every check again (cover, claim rules, proof, the shopper's own address). Both actions
are same-origin only and act for the session's shopper only. On success, the redirect comes back
as `{ ok: true, to }`.

**Differences from React.** After the first upload or link, the script draws the photo tiles, the
Remove buttons and the links list from React's components as read, not from a parity case (the
parity cases cover the first server render only). The video length check (30 s) and the size and
type limits are the same as `claim-file-rules.ts`.

**Routing.** New page kind `account-warranty` (`STOREFRONT_RS_PAGES`; TS `TOKEN_RUST_PAGES`, Rust
`Kind::AccountForm(n, Form::Warranty)`). It is opt-in: nothing changes until the kind is listed.

**Still handed back.** These stay with Next:
- `account-warranty:claims-closed`: blocked, or over the limit. React shows "Please contact us"
  (`ReturnsClosed`), which is not ported.
- `:signed-out`, `:not-found`, and `:closed` (claims off, or nothing covered with units left:
  Next redirects to the order).
- `:liquid`, `:staff`, `:template`.
- Stored values Rust is unsure of: `:returns-policy`, `:date`, `:time-zone`, `:branding`,
  `:theme-colour`.

**Checks.**
- Parity cases in `testdata/account_warranty_cases.json` (`tools/page_parity/gen_account_warranty.tsx`):
  - `one-line-serial`: one item picked, serial asked, order address, photo and video proof.
  - `choose-from-order-day`: four lines, two hidden (not covered, nothing left), counted from the
    order day, saved addresses, photos only, Points in the nav.
  - `no-serial-no-proof`.
- Vitest `theme-actions/[action]/return-request.test.ts` (warranty and claim-video parts).

**Live.** Returns and claims are off on live. Going live needs a release (the Next theme actions)
and `account-warranty` in `STOREFRONT_RS_PAGES`. Not tried in a browser yet: the script was run
only against the parity HTML in happy-dom, with uploads faked.

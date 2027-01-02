# Rust account order page: "Change address"

**What changed.** The Rust storefront's account order page (`apps/storefront-rs/src/pages/render/account/order.rs`)
now draws the Change address block in "Need help with this order?" (after Cancel, `pin` icon)
while the shop's self-service state says it can be used, instead of handing the page back to
Next. Its button opens the account's address form in place (`account/order_address.js`), as
React's `SelfServiceAction` does: `AddressForm` started from the order's shipping address
(ids `address-order-*`), titled "New delivery address", with "Save address" / "Keep this
address" and no default-address switch. The form's markup comes from the address book's
drawing, now `addresses::address_form` (the book's output is unchanged), and its behaviour (state
picker with search, field errors, pending button, PIN/state check) from the shared
`addresses::ADDRESS_FORM_JS`, which the address book's script now also uses. It posts to a new
theme action, `/theme-actions/order-address` (`app/-s/[storeId]/theme-actions/[action]/route.ts`,
same-origin only), which runs the same `shopperAddressAction` and returns its JSON (`{ok:true}`
or errors per field, `form` for the whole form). On success the page shows "Your delivery
address is updated." and loads again.

**Nothing self-service hands back now.** `account-order:self-service` is gone.

**Checks.** Parity cases `address-and-cancel-open`, `address-open` (the closed block; the open
form is client-only and not parity-tested); script test `address_form_script`.

**Live.** Needs a release (the Next route) and `account-order` in `STOREFRONT_RS_PAGES`.

# 17 Dec: unpaid checkouts show the shipping address

The draft page of a shopper's unpaid checkout (`checkout-draft-view.tsx`) listed contact, payment
method and last activity, but never the address, although `orders.getDraft` returns it. The
Checkout card now shows "Shipping address" under Contact, or "No address given yet".

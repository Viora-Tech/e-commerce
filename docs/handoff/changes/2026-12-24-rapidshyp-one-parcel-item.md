# RapidShyp gets the parcel as one item (24 Dec 2026)

Order 2635 (7 skates, 0.5 kg box) was booked on Amazon via RapidShyp at 2.6 kg and charged
₹218.09 (refunded on cancel). The 19 Dec fix (`productWeight` per item) does not work: the entry
RapidShyp made that day for "ClawGear Skates Control / 160" holds 500 g, the whole parcel. RapidShyp
saves a new product at the parcel's weight and bills the sum of its saved products.

Now `create_order`, the wrapper and `create_return` send ONE item: name "Order <ref>: <what is
inside>", SKU `ORDER-<ref>` (always a new entry), 1 unit, the items' total price, `productWeight` =
parcel weight. The billed weight is then the parcel's. In RapidShyp the order and label show that
one line. `checkWeight` / the booked-weight note stay as a safety net.

To prove on live: book one multi-item order with a RapidShyp service and check the wallet charge
and the order's weight in RapidShyp.

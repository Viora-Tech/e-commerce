# 17 Dec: the EMI badge on the product page

The banner under the price has the look the owner approved on 17 Dec: a tab on its top edge, raised
letters, the lowest monthly amount large with its number of months, and a filled button. It replaces
the soft banner of 9 Dec on every theme, the live one included, once released.

- **Snapmint on:** EMI on UPI leads ("Recommended", "Buy on EMI with Snapmint", "Pay ₹X now"). Card
  EMI is a slim strip under it with bank marks and a dark "View plans" key.
- **Snapmint off:** card EMI gets the banner ("Easy EMI", "View EMI plans").
- **"0%"** is drawn only when the very plan named in the banner adds nothing to the price
  (`zeroCost` in `emi-sheet-view.ts`); otherwise the letters say "EMI".
- **Colours:** the box uses the shop's brand colour and the button the same fill as Add to cart
  (`--emi-fill`). A partner's own colour stays in its logo.
- The offers line, "Secured by Razorpay" and the plans sheet are unchanged.

Files: `app-blocks/emi-offer-cards.tsx`, `emi-mark.tsx` (new), `emi-sheet-view.ts`,
`data/emi-offers.ts`, `styles/component-emi.css`.
Tests: `packages/plugin-emi/test/blocks.test.tsx`, `packages/blocks/test/emi-offers-view.test.ts`.
Card EMI was checked in the browser with sample amounts only: no card gateway is set up locally.

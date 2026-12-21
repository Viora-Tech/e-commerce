# Merchant app: scan a code no product has

Scanning (or typing) an unknown code used to end at "No product has this code". It now asks what the
code is and saves it (apps/merchant, Figma "Scan a new code · app" 1410:3860, 18 frames).

**The steps** (`lib/new-code.ts` decides them, `hooks/use-new-code.ts` sends)

- Every code is looked up as a product's code and as a serial. Known product: as before. One known
  serial: opens that piece. Both, or several: the member chooses. Neither: "New code. What is it?".
- **Same on every box**: choose or add the product, "Is it new stock?", then one call
  (`inventory.saveScannedCode`) writes the barcode and adds the units.
- **Only on this piece**: choose or add the product, turn serial numbers on if they are off, "Is it
  new stock?" once a round, then box after box. Nothing is saved until Finish
  (`serials.addWithStock`). "Scan more of this product" is a new round, so it asks again. "Type the
  number" is there for a damaged label, with the same checks as a scan.
- A shop barcode (EAN, UPC) cannot be a serial, so "Only on this piece" asks for the other label.
- Typed codes on Add stock go on in the same page (`/scan?code=`). Without a camera the steps are an
  ordinary page and serials are typed.

**Rules worth keeping**

- One request id per save (`requestFor`): the same answer or list keeps it, any change makes a new
  one. After a lost answer the choices and the list are locked and only "Try again" is offered, so
  the same id goes out and the server adds nothing twice.
- Each serial is looked up before it joins the list. Without an answer it joins anyway, and the
  server checks it again on Finish; the ones it refuses are listed with the reason.
- A barcode is never written over one the member did not see: `BARCODE_CHANGED` opens "Replace the
  barcode?" again with the new one.
- A new product whose save got no answer is looked for by its barcode before anything else; without
  a barcode it is not sent again.
- `useScanner` has a new `paused`: the page says when to read, instead of `next()` after each result.
  Pages that do not pass it work as before.

**Roles** (`codeRights`; both need to read products and stock)

- Changes stock, not products: serials only. "Same on every box" is off with the reason, there is no
  "Add a new product", and for a product with serial numbers off it says to ask the owner.
- Changes products, not stock: a barcode as "Already counted" only. They reach the scanner from the
  Search tab; a known product is shown without "Add to stock".
- Neither: "Your role cannot change stock", as before, and no scan button leads there.

**Limits**

- "Scanned just now" shows the count the look-up gave, which adds up the places that sell online;
  search shows the count at the place the stock goes to. The count after saving is always right.
- Items made from other items cannot carry serials (the server refuses it), so the app says to put
  the serial on the item inside.

**Release the server first**: an older server has no `saveScannedCode` and `addWithStock`, and its
search rows lack the new fields. No new package, so Expo Go works. Not tried on a phone yet.

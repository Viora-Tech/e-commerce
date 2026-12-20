# Make numbers and print stickers (serial numbers)

On `dev`. Migration `0316_serial_stickers` (two new tables). How it works:
`docs/design/serial-numbers.md`, "Our own numbers and stickers".

- **Screens**: "Make numbers and print stickers" in Receive items and in Missing serials opens one
  dialog (`components/serials/stickers-dialog.tsx`): prefix, how many, sticker size, print on.
- **API** (`serials` router): `getNumberPlan`, `getReceivingNumbers`, `makeNumbers`,
  `printStickers`. The last two need the same permission as adding serials.
- **PDF** (`@commerce/invoices/sticker-pdf`): 40 x 20, 50 x 25 or 75 x 50 mm, on 4 x 6 in labels,
  one per page for a sticker roll, or A4. Geist Mono was added to the invoice fonts for the number.
- `code128Values` takes `{ short: true }`, which packs the digits in pairs. Documents do not use it.

Left undone:

- Not printed on a real printer. Barcodes were read back by software from 203 dpi pictures of the PDF.
- Units in stock: "Print again" is in the dialog until it is closed. There is no list of old
  stickers to print from later.

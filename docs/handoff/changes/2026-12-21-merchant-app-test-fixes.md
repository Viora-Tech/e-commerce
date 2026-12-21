# Phone app: fixes from the owner test (21 Dec 2026)

- Scan a new code: the two choices had no space on the left (`ChoiceRow` now uses `px-3`).
- Refund: way, method and reason are folded into `PickField`, a dropdown that opens in place. "No reason" is an answer now.
- Product menu, Share: an iPhone drops the share panel while the menu sheet is still closing. `HeaderMenu` now waits for
  the sheet to be gone (`onGone`, Modal `onDismiss`), with a timer as safety net. Not proven on a phone yet.
- Name example is "Wireless mouse, black".

Open: change the name of a product, and delete a product, from the app.

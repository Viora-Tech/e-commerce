# Serial numbers: import and returns tested, six fixes

Tested on localhost with a real file and a real order: import, pack two units, return one, receive
it, put it back in stock.

- Import: a serial Excel shortened (8.9E+12) is left out with a reason, never saved as a wrong
  number; the same SKU in capitals and small letters counts as one.
- Packing: when a scanner types fast, a right scan no longer hides the warning of the wrong scan
  before it (`seen` in `use-pack-scan.ts`).
- Receiving a return: no more serials can be picked than units on the return. The form stops at
  that number and the server refuses more (`SERIAL_TOO_MANY`).
- The return page says which serial came back (`cameBack` from `serials.checkClaim`).
- The Returns list and page show a guest's name from the delivery address instead of "Guest", and
  the list can be searched by it.
- "Which serial came back?": spacing, and no needless scroll bar.

No migration. Not tested by hand: an exchange or a warranty claim with serials (tests only).

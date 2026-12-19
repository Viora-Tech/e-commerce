# App scanner: zoom, and it says when a barcode is not a serial

- A zoom button beside the torch (two steps, then back), on every scanner screen. Small labels are
  read from 15 to 20 cm away with zoom; held closer, the camera cannot focus.
- The serial scanner used to ignore shop barcodes (EAN, UPC) without a word, which looked like a
  broken camera. It now says "This barcode is the same on every box. Scan the serial number label."
  They are still never saved as a serial from the camera (`serials` in `hooks/use-scanner.ts`).

Not tried on a phone by us yet. The steps differ per system, because expo-camera counts zoom from
the phone's highest zoom on Android and along a curve on iPhones. No API change, no migration.

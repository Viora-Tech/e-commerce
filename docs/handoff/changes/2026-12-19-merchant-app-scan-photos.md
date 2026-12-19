# Merchant app: barcode scanner and product photos (19 Dec 2026)

Straight on `dev`, not released. No migration, no server change. Uses `expo-camera` and
`expo-image-picker`. **Not tried on a phone, and nothing was uploaded to a server.**

## Scanner (`/scan`, Figma Scan 1362:1125)

- Opened by "Scan with the camera" on Add stock. Asks for the camera only there; when refused it
  says so, opens the phone's settings, and typing still works.
- Reads EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39 and QR. One read per label
  (`lib/scan-code.ts`): the same label is read again only after it was out of view for 1.5 s.
- A code only looks the product up. Stock changes after "Add n to stock" and its confirm sheet. Both
  screens share `hooks/use-stock-flow.ts` and `components/stock-results.tsx`.
- A 12-digit UPC and the EAN-13 with a 0 in front are tried both ways, typed codes too.
- The camera is taken off the screen when it loses focus or the app leaves the front.
- Figma says "it adds on its own"; the app says "it reads on its own", because it does not add.

## Photos (product page)

- Same steps as the admin: `media.presign`, PUT to the storage, `media.confirm`. These accept the
  app's token and check `content.write`, size and type.
- The photo is put on the product with `products.setVariantImages` (`products.write`), called twice:
  once to add it to the end of the gallery, once to give that variant its own photos back. The
  admin saves the whole product form instead, which from a phone would write back every price and
  setting. The activity log shows both calls. A small `products.addImages` would be cleaner.
- Shown only to members with both permissions and no "Needs approval" on either.
- The type and size come from the file itself: on Android the picker reports the original's, and
  the storage refuses a file that does not match what was announced.
- "Try again" goes on from where it stopped and reads the product first, so a lost answer does not
  add the photo twice (`lib/photo-upload.ts`).

**Localhost and stores without cloud storage:** files on the server's own disk go through
`/api/uploads`, which takes only the admin's cookie. It was left as it is, so there the app says to
add the photo on a computer. To allow it, that route would have to read the mobile token as
`procedures/base.ts` does.

## Permission texts

In `app.config.ts`. The microphone is turned off in both plugins. They need a new build; Expo Go
shows its own words.

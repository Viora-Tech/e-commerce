# Adding a product photo is one call (19 Dec 2026)

Straight on `dev`, not released. No migration. Follows `2026-12-19-merchant-app-scan-photos.md`,
whose two `products.setVariantImages` calls this replaces.

**Bug:** the merchant app put an uploaded photo on a product through one of its variants, then gave
that variant its own photos back in a second call. When the connection dropped in between, the photo
stayed on that one variant, and was its main photo if it had none.

**Now:** `products.addImages({ id, mediaIds })` (`products.write`), `addProductMedia` in
`packages/core/src/media/add-product-media.ts`.

- One transaction: all photos are added after the ones already there, or none is. No photo moves and
  no variant's images or main image change.
- The product and the files must be the store's own, and the upload must be confirmed. At most 50
  photos and videos per product (`PRODUCT_MEDIA_MAX`).
- A photo already on the product is skipped, so the app just sends the call again after a lost
  answer. The product row is locked, so calls at the same moment do not clash.
- The shop's cached pages follow through the database triggers on `product_media` and `product`, and
  `catalog.products_changed` is written, as with `products.setVariantImages`. The app reads its
  product data again after every try, also a failed one.

The web admin is unchanged; it still saves the product form. **The server has to be released before
an app build with this change.** Against an older server the photo is uploaded to Files, the last
step fails with the normal error, and the product is not changed.

Uploading still does not work on localhost: `/api/uploads` takes only the admin's cookie. Not tried
on a phone.

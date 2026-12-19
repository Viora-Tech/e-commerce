# 17 Dec: a sale no longer makes the next view of every page slow

**Release order: any. One release is enough.** The storefront and the worker deploy separately, and
code from before this change ignores the new "stock changed" message. So the trigger (migration
`0303`) looks at who is listening each time stock is written:

| Listening right now | Message sent | Effect |
| --- | --- | --- |
| Any old storefront or worker (session name `storefront-cache`) | the plain store id | as before this change |
| Nobody, or the database hides its sessions | the plain store id | as before this change |
| Only new code (`storefront-cache-v2`) | `<store id>:stock` | pages stay fast |

The fast behaviour starts by itself once the last old process stops, and a rollback turns it off.
New code on a database without `0303` works as before. The one gap: an old process that connects
during the milliseconds a stock write is being saved can miss that one write until the next one.

## What changed

Every order writes stock, and a stock write threw away every ready page of the shop. Now:

- For at most **30 seconds** (`STOCK_WINDOW_MS`, `apps/storefront/src/lib/cache-versions.ts`) a page
  may be answered with its copy from before the sale, while the new one is drawn in the background.
  The 30 seconds run from the first stock write the copy does not have; later ones never extend it.
- Any other change (price, discount, theme, publish, catalogue, market) ends every older copy at
  once, as today. An order that uses a discount up to its limit counts as such a change.
- Up to 24 recently viewed pages are drawn again about 3 seconds after a sale, one at a time, at most
  one round in 10 seconds, waiting while shoppers' own pages are queued. After an edit it is still 8.
  The 48 MB page memory is unchanged.
- An older copy is sent `private, no-store`, so Cloudflare cannot keep it after a purge. The purge
  itself is unchanged.
- Never an older copy: cart, checkout, account, signed-in shoppers, previews, the editor, the
  password page, forms, a market chosen by cookie, and `?section_id=` requests.

A purchase never uses a page: add to cart, the cart and the order read stock and price from the
database, and placing the order locks the stock. A shopper can see "in stock" on an item that sold
out seconds ago; adding or ordering it is refused, as before.

**Note:** a stock edit in the admin is a stock write too, so its first view can still show the old
number; the next view, a moment later, has the new one.

A whole sale was checked, not only the stock row: a paid order for a pack (stock from another item)
with a discount, then packing it, and cancelling one, each send only the stock message.

## Measured on the local shop (dev server, busy PC, so only compare across a row)

First view 0.08 s after the write, middle of 7 tries, in seconds:

| Page | After an edit (what a sale did before) | After a sale now | No write |
| --- | --- | --- | --- |
| Home | 3.5 | 0.5 | 1.5 |
| Product | 3.8 | 1.0 | 1.3 |

On a real product (local data, put back after): an edited price showed on the first view. Selling an
option out showed the older copy at once (0.43 s), and the sold-out page 2 seconds later.

Collections could not be compared fairly: the PC ran out of memory during that part. Live was 0.55 s
on a first view against 0.16 s after it.

The local dev server still has its old listener, so it keeps the old behaviour until it is restarted.

Tests: `packages/db/test/storefront-cache.test.ts` (messages, any deploy order),
`storefront-cache-sale.test.ts` (core, whole sales), and in `apps/storefront/src/lib`:
`cache-versions`, `page-copies`, `stock-warm`, `store-cache-earlier`, `recent-pages`,
`store-changes`.

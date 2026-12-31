# Shopper check

Clicks through the storefront like a shopper, on a desktop window (1440 wide) and then a phone
window (400 wide). Each window gets a **fresh browser context**: its own cookies and its own cart,
never your Chrome profile. It adds its own test items, removes them at the end, and opens Checkout
without typing anything. Unit tests do not catch "the button does nothing" or "one click added two";
this does.

## Run it

Before a release, on localhost (Next on 3100 with the Rust storefront behind it):

```sh
bun --no-env-file tools/shop-check/run.ts --base http://localhost:3100 --store waimers
```

Right after a release, on live (once; it is a shopper, not a load test):

```sh
bun --no-env-file tools/shop-check/run.ts --base https://www.waimers.in --store waimers
```

It uses Playwright from the root `package.json` (no install needed). If Playwright's own Chromium
is not downloaded it falls back to the installed Google Chrome (`channel: 'chrome'`), still with a
fresh temporary profile.

Flags:

| Flag | Default | What |
| --- | --- | --- |
| `--base` | (required) | Shop address, no trailing slash needed |
| `--store` | `waimers` | Preset: collection, search word, "Added" label |
| `--collection` | preset (`/collections/glass-mousepads`) | Listing used for steps 2 and 3 |
| `--product` | first in-stock card that is not the card added in step 3 | Handle or `/products/...` path for step 4 |
| `--search` | preset (`pulsar`) | Word typed into search |
| `--added-label` | preset (`added`) | Regex the card button must show after an add |
| `--only` | both | `desktop` or `phone` |
| `--out` | `<temp>/shop-check` | Folder for the report (a timestamped subfolder is made) |
| `--headed` | off | Show the browser window |
| `--footer-limit` | 100 | Max footer links to request |

Exit code: 0 when nothing failed, 1 on any FAIL, 2 when it could not start.

## What each step checks

| # | Step | PASS when |
| --- | --- | --- |
| 1 | Home loads | 200, no console errors, no same-origin 4xx/5xx (strict) |
| 2 | Collection | 200, cards shown, `x-storefront-render` recorded, sort "price low to high" changes the order, a filter + Apply changes the results, page 2 shows other cards |
| 3 | Card Add to cart | One click (after hovering the card on desktop): cart count +1 exactly (checked again 1.5 s later), URL unchanged, button reads "Added". When the shim config has `cartFrame:true`: `#wc-cart-frame` is made, its document answers 200, it says `ready`, and when the drawer is live with Open on add it shows (`is-open`) within 6 s |
| 4 | Product page | 200, a variant picker shows the options when the product has more than one variant (`/products/<handle>.js`), main Add to cart once: +1 exactly, URL unchanged; when step 3 found a live drawer it must open |
| 5 | Cart page | + and − change the count and the totals shown; Remove (when two lines) lowers the count and the totals. A + disabled on every line (stock or per-order limit) gives WARN, not FAIL |
| 6 | Checkout | Check out from the cart loads `/checkout` (200) and shows a total. Nothing is typed, nothing submitted |
| 7 | Search | Overlay shows product results for the word; on layouts whose search button opens the search page, that page shows results |
| 8a | Header menus | First menu opens (`aria-expanded`, open `<details>` or a visible panel) |
| 8b | Footer links | Every same-origin footer link (max 100) answers 200 after redirects (desktop only) |
| 10 | Cleanup | Removes every line from the cart page until the count is 0 (always runs, even after a failure) |

Every step also records console errors, failed same-origin requests and same-origin 4xx/5xx. They
turn a PASS into WARN; a same-origin 5xx fails the step, except a prefetch/prerender the shop sheds
while busy (tagged `speculative:` in the report, see `apps/storefront/src/lib/render-admission.ts`).

## Output

- A table on stdout (one row per viewport and step).
- `report.json` with every step's facts (render header, counts, frame status, cart counts before and
  after), console errors and bad responses.
- A screenshot of each failed step, named `<viewport>-<step>.png`.

## Safe on live

Read-only shopper actions in its own context: it adds then removes its own items, never signs in,
never types personal data, never applies a discount code, never submits checkout, and opens each
page once. The cart count is read from `/theme-actions/cart` (what the shim answers `/cart.js`
with in the page).

## Files

- `run.ts`: flags, browser, the step order, the table and report.
- `flows-browse.ts`: home, collection, search, menus, footer links.
- `flows-cart.ts`: card add, product page, cart page, checkout, cleanup.
- `helpers.ts`, `recorder.ts`: cart reads, selectors, the step runner and what it collects.

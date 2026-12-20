# Three small fixes: refused add to cart, pre-order feeds, Enter on the address

## A refused add to cart says why

- Before: sold out, pre-orders full, the cart limit and the like were thrown from the server
  action (which loses its words in production), and most buttons ignored the one reason that did
  come back. The shopper pressed Add and saw nothing, or only "Try again".
- Now `addLineAction`, Buy it now and quantity breaks answer with the reason in the shopper's
  words (`apps/storefront/src/lib/cart-refusal.ts`, copy in `data/cart.ts`, Hindi in
  `data/hi/cart.ts`). `addToCart` in core answers how many units went in, so a cart that already
  holds the most it may says so too.
- Shown as an alert by the button pressed: product cards (both themes), the sticky bar, the
  accessories list, the cart drawer's suggestions, extras and gift, and the chat's product card.
- Imported themes: `/cart/add` answers 422 with `status`, `message` and `description`, as Shopify
  does. The live theme shows it itself on the product page. Its product cards and sticky bar post
  their form for real (our renderer gives it the address `/theme-actions/cart-add`, so the theme's
  script leaves it alone): the page comes back and the shim (`lib/liquid-shim.ts`) shows the reason
  in the form of that product, or as a note at the foot of the screen when the form is gone or out
  of sight until hovered. No theme file changed.
- A theme that sends several products at once as a form (`items[0][id]`, the live theme's ticked
  accessories) now adds them all; before, nothing was added, the main product included.

## A product's own pre-order settings reach the Google and Meta feeds

- A product on pre-order by its own settings (no campaign) went out as out of stock. It now goes
  out as `preorder` with its ship date, by the product page's rule: launched, pre-order on, and
  units left under its limit. A campaign that is not for that channel still keeps it out of stock.
- With no usable date (none set, in the past, or over a year away) it still goes out as
  `preorder`, without `availability_date`. No date is made up. Google then limits that item until
  the shop sets a ship date.

## Enter on the address while the PIN code is being looked up

- The press was spent on calling the city missing, a moment before it filled itself in. It is now
  kept and the checkout goes on once when the city and state land
  (`apps/storefront/src/lib/use-place-lookup.ts`). It does not when the PIN code or another field
  changed meanwhile, or when a field is wrong: that field is pointed at, as before.

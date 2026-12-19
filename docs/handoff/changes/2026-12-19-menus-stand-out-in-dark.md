# Menus stand out from the page in dark mode

- Menus, selects and popovers had the cards' own colour (`#171717`) and almost no edge in dark mode,
  so an open menu melted into the rows behind it. They are now one step lighter (`--popover`) with a
  clear edge and a real shadow (`--shadow-menu`, used by `glass-popover`). Light mode is unchanged.
- The order and bulk menus also carried `shadow-lg`, which replaced the shared edge and shadow.
  Removed. Don't add a `shadow-*` class to a menu: it switches `--shadow-menu` off.
- Receive items: long product names wrap to two lines, so the colour is no longer cut off.

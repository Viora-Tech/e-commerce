# List pages: smaller gap under the table (28 Nov 2026)

Owner, checking #1813 on live: every full-height list page (Orders, Products, Collections, ...)
had a large empty band under the table card. It was PageBody's `md:pb-8` plus the admin panel's
`md:pb-6`, kept free for the floating bug-report button.

- `PageBody`: on a page with a `ResourceTable fill`, bottom padding is `pb-5`, the same as the top.
- `admin-frame` `main`: its extra `md:pb-6` drops on those pages.
- Bug-report floating button hides on those pages from `md` (it would sit on the table footer);
  the account menu opens the same report flow.

Other pages (settings, forms, phones) are unchanged.

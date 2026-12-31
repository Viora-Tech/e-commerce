# storefront-rs: sending a built form (31 Dec)

Branch `storefront-rs-forms-port` (from `origin/dev` a2c738562; the name `storefront-rs-forms`
was already taken by an empty branch in another worktree). Not pushed or merged. Nothing
changes for shoppers until `STOREFRONT_RS_ACTIONS` names `forms`.

## Done: form sending in Rust

- New Rust action `POST /rs/actions/forms/<slug>/submit` (`apps/storefront-rs/src/actions/forms.rs`).
  It does what Next's `submitCustomForm` does: same checks (`checkSubmission`: every field
  type, required marks, email / phone / web address / choice rules, agreement words with
  `{field_key}` filled in, signature rules from contracts), same answers and status codes
  (200 `{"ok":true}`, 422 `closed`, 422 `invalid` with the field codes in JavaScript's key
  order, 429 `limited`), same rate limit on the same Redis key
  (`ratelimit:custom-form:ip:<store>:<ip>`, 5 per 10 minutes, so Next and Rust count together),
  same honeypot (`company_website_url` answers "sent", nothing kept), same rows: the
  `custom_form_submission` row and the `forms.submission_received` outbox event in one
  transaction. The email is only queued, never sent by Rust.
- Next side: `apps/storefront/src/lib/storefront-rs/forms.ts` and the submit route ask Rust
  first while `STOREFRONT_RS_ACTIONS` names `forms` and the post is 1 MiB or less. After
  Rust's 200, Next nudges the outbox relay, as it does after its own save. Any other Rust
  answer than 501/5xx/403/404 goes to the shopper as it is.

## Still Next's (Rust hands back with `501` + `x-rs-fallback`, before counting or writing)

- Any uploaded file (`forms:files`): private file storage is not in Rust. A file box left empty
  is fine.
- A body over 1 MiB (`forms:large`), a post that is not a plain browser multipart post
  (`forms:content-type`, `forms:multipart`, `forms:part-*`, `forms:utf8`, `forms:bom`).
- A field list not shaped the way `cleanFields` saves it (`forms:fields`), or a field or post
  key such as `constructor` that JavaScript objects treat specially (`forms:key`; TS can even
  crash on that one).
- A cut at 500 / 5000 / 200 / 254 / 120 characters that falls inside an emoji pair
  (`forms:surrogate`), a web address with non-English letters (`forms:url`), a drawn signature
  whose ink length is within a hair of the minimum (`forms:ink`), Redis failing (`forms:redis`).

## Not done: the form page `/forms/<slug>`

Still Next's: the proxy sends it straight to Next's own route, never to Rust. It is a full
React client page in its own document, and Rust has none of its parts yet: `themeToCss`, the
checkout look (`storeCheckoutLook`, `withThemeLogo`, `checkoutBrandingVars`), Next's font class
names and the build's page stylesheet address, and above all the page's browser code (signature
pad drawing, live agreement words, file list, the browser's own checks, sending, "Send
another"). That cannot be proven equal by comparing HTML alone; it needs a Rust document plus
a hand-written script checked by clicking through it. There is no form block in Liquid or
Blocks themes (theme contact forms are a different feature, already handled).

## Proof

- `tools/actions_parity/forms.parity.test.ts` (own config `forms.vitest.config.mts`, no env
  file): the same bytes posted to TS (Next's code around the real `checkSubmission`,
  `saveSubmission`, `publicFormBySlug`, rate limiter, `clientIp`) and to the Rust binary, each
  from its own IP, on a scratch copy of the local database (`commerce_sfforms`, migrations
  0328–0332 added, Forms app switched on for the copy's store; dropped afterwards). Compared:
  status, exact JSON text, every submission row (form, data with times blanked, files,
  submitter name and email) and its outbox event. A Rust hand-back is redone by TS, as Next does.
  Result: 66 cases (72 posts), 0 mismatches; Rust did 64 posts, 8 were handed back (file,
  urlencoded, broken multipart, 2 × `constructor` key, emoji cut, non-English web address,
  BOM). The rate limit is one bucket: 3 TS posts then 3 Rust posts from one IP give
  200 ×5 then 429.
- `cargo test --bin storefront-rs`: 351 passed, 0 failed, 6 ignored (6 new unit tests in `forms.rs`).
- `lib/storefront-rs/forms.ts` type-checked alone with a scratch tsconfig: no errors in it.

## Not checked

- Next in front of Rust (the real forward and the outbox nudge) and a browser.
- Timeout risk, same as the cart actions: if Rust saves a post but answers after Next's timeout
  (3 s by default), Next saves it again (two rows, two emails).
- Posts with files through Rust (they always go to Next).

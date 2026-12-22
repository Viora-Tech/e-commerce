# Warranty claim form: owner feedback (22 Dec)

Shop side of the owner's claim-page feedback. Admin (blocking, pending badge, media view) and the
claim message thread are separate changes.

- **Wider page.** `warranty-form.tsx` now uses the order page's grid: the claim (item, what is
  wrong, photos, serial) on the left, pickup + "Send claim" in a sticky 22rem column on the right
  from `lg`. Phones are one column as before.
- **Empty parts shown.** "Send claim" checks `claimGaps` (`lib/claim-file-rules.ts`): item,
  problem, "Tell us more" (now required, 10 letters at least), photos/video when the store's
  Settings → Returns → Warranty claims proof rules ask for them (a pasted link counts), serial
  when asked. Each empty card gets a red ring and its own line, the page scrolls to the first one
  and focuses it, and "Fill the N parts marked in red" sits above the button. Marks clear as
  parts get filled. New card wrapper: `claim-section.tsx`; `ACCOUNT_CARD_INVALID` in
  `account-classes.ts`.
- **Server refuses an empty description** in `sendWarrantyClaim` (`aftercare-submit.ts`), so the
  public "Return or claim" page's warranty claims need 10 letters too (its form shows the error).
  Proof rules are checked in the browser only.
- **Upload limits.** Claim photos 2 MB each, video 10 MB (`CLAIM_PHOTO_MAX_BYTES`,
  `CLAIM_VIDEO_MAX_BYTES`), checked in the browser, by the upload route and on submit. These
  rules are shared by the account claim form and the public "Return or claim" page uploads
  (claim and return videos). The account return form keeps `RETURN_PHOTO_MAX_BYTES` (5 MB).
- **Paste a link instead.** A too-big file is named with its size and offers "Paste a link
  instead": up to 3 http(s) links (`claim-links.tsx`). Saved in the new
  `return_request.links text[]` column (migration **0323_claim_links**, additive, default `{}`),
  through `RequestWarrantyInput.links` in core. The public page has no link field yet.
- **Order page tracking** shows the latest 5 scans, then "Show all updates (N)" / "Show less"
  (`tracking-events.tsx`).

For admin: read `returnRequest.links` (string[]) beside `photos` and `videoUrl`; open them in a
new tab with `rel="noopener noreferrer nofollow"`.

Checks: vitest `claim-file-rules.test.ts`, `aftercare-submit.test.ts`, `returns-actions.test.ts`,
`src/lib/page-styles/`; storefront and core tsc (only other agents' open errors left), biome,
lint:shadcn, lint:components. Not checked in a browser (extension not connected).
Local DB: the column was added by hand (`ADD COLUMN IF NOT EXISTS`); `db:migrate` repeats it
safely.

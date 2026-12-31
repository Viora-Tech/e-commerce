# UI polish on existing admin screens (Settings, Apps, Analytics, Online store, Markets, Discounts, shell)

Branch `ui-polish-admin-more`, from `origin/dev`. Small fixes against "UI polish" in
`docs/conventions.md`; no redesign, no copy or behaviour change.

## What you will see

- Discounts list and the discount Summary card: the discount code is in the mono font, so 0 and O
  differ, and a long code wraps instead of pushing the page sideways.
- Analytics › custom report editor: the editor box shows a ring while you type in it (it had no
  focus mark).
- Dialogs and scroll boxes that are capped to part of the screen (checkout text, payment rule,
  market activity, theme version history, theme import report, theme needs, Shopify import issues,
  the editor command bars, every `ScrollSection`) measure the visible screen (`dvh`), so on a phone
  their bottom is no longer hidden behind the browser bar.
- Codes in app pages use the mono font: AWB in courier "Recent shipments", buyer GSTIN in GST
  invoices, the GSTIN on a GST return summary, SKU lines on an invoice, loyalty reward codes on the
  customer card, EMI offer codes in the picker, and the Meta pixel test event code.
- Segmented switches (live globe settings, language and region, bug reports): picking another
  choice no longer nudges the other choices sideways (the bold label used to change the width).
- Analytics › Live view "Behaviour" card: each number column can shrink, so it cannot push the
  card wider on a narrow screen.
- Themes › Edit code: the amber "unsaved" dot on a file tab now has the word "Unsaved" as a hover
  hint and for screen readers.
- Next step banner (shared): the done tile uses the success text colour token, so its tick reads
  in dark mode (it was white on light green).

## Shared files touched

`components/layout/pill-tabs.tsx`, `components/layout/scroll-section.tsx` and
`components/layout/next-step-banner.tsx` are used outside this area too; the changes only fix a
rule break and look the same elsewhere.

## Left on purpose

- Brand or storefront look-alike colours (WhatsApp phone preview and chat button, Year recap
  thumbnail, back-in-stock storefront preview, app logos, theme editor canvas chrome, card
  samples): they copy a look that is not ours.
- Tab gliding, success ticks, skeleton fades and other transitions that are missing: adding one to
  an existing screen needs the owner's yes (conventions, "Transitions").
- Theme code editor textarea has no focus ring; the caret and current line number show focus in
  that full-panel editor.

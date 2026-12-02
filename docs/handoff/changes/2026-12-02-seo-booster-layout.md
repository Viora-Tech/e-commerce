# Online store › SEO: laid out like Booster SEO

Committed straight to `dev`. No migration, no API change. Owner chose "copy a top Shopify SEO
app's UI"; the reference is **Booster SEO** (listed now as "BOOSTER AI SEO + AEO OPTIMIZER",
apps.shopify.com/booster-apps-seo-optimizer), studied from its public App Store screenshots only
(not installed): "SEO Reports so far" (tiles + tabbed report table) and "Connect Google Search
Console" (numbered step checklist).

## Report tab (/online-store/seo)

- Under the tabs, an info line: "Checked N live products, N collections and N published pages."
- The score card (ring + chips + area counts) became Booster's tiles: eight separate cards, a
  centred label over one big number: SEO score (out of 100 · band, coloured by band), High /
  Medium / Low impact issues (High in red), Product / Collection / Page / Menu issues.
- Fix with AI is a full-width card; its buttons sit in one wrapping row.
- Issues to fix is Booster's report table: underline tabs with a count each (All, High impact,
  Medium, Low), then columns status glyph, Impact chip, Item (title + type), Problem, and an
  outline Edit button per row. Paging (Show 50 more) unchanged.

## Search opportunities tab (/online-store/seo/assistant)

- With Google numbers: four tiles over the list (Pages on Google, Views on Google, Clicks from
  Google, At position 4–15), summed from the rows already loaded. The list's filters are
  underline tabs with counts; rows, selection and Fix with AI are unchanged.
- Without numbers: Booster's checklist in one card: 1. install the app, 2. sign in and pick the
  property, 3. Google sends numbers; finished steps show a Done chip, the current step its
  button, the last a "Waiting for Google" chip.

## Files

- `apps/admin/src/components/seo/`: new `seo-stat-tiles.tsx`, `seo-report-tiles.tsx`;
  `seo-score-card.tsx` removed; `seo-report-page.tsx`, `seo-issues-card.tsx`, `seo-fix-card.tsx`,
  `seo-assistant-page.tsx`, `seo-opportunity-list.tsx`, `seo-assistant-empty.tsx` changed.
- Copy: `data/seo-report.ts` (`score.tiles`, `score.note`, `issues.columns`),
  `data/seo-assistant.ts` (`tiles`, `states.steps`), Hindi in `data/hi/`.
- Not seen in the browser: the ready state of Search opportunities (the local store has no
  Search Console data).

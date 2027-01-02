# New admin: first-load placeholder shaped like the page, and far fewer code files

**What (owner approved, items 3 and 4):**

1. **Better placeholder while the admin first opens.** It used to show four grey bars in the
   sidebar and an empty dark panel. Now `ShellPending` (`apps/admin-spa/src/pages/shell-pending.tsx`)
   draws the admin frame as it will look:
   - **Sidebar** (`shell-pending-sidebar.tsx`): the real menu from `data/navigation.ts` (Workspace,
     Sales channels, Apps heading, Settings), in the member's language, with the open page's
     section lit and its sub-pages listed, the same row sizes as the loaded rail. No counts, pins
     or buttons yet. The store tile and name, the domain pill, the installed apps and the member's
     row are quiet shapes, since they need the shell's data. Hidden on phones, as the loaded rail is.
   - **Top bar:** the menu button, search box, Ask AI and the right-hand buttons as shapes.
   - **Content panel** (`shell-pending-page.tsx`, shape from `src/lib/pending-shape.ts`): Home
     shows `DashboardSkeleton`; list pages (orders, products, customers, drafts, stock lists and so on)
     show their real title and the table outline (`ListPageSkeleton`: header, toolbar row and rows);
     a record (`/orders/1042`, `/products/new`) shows `DetailPageSkeleton` (the order frame for orders
     and returns, columns for drafts, title plus two columns of cards otherwise); Settings, Account
     and anything else get `SectionPageSkeleton`. These are the same parts the pages' own
     `pendingComponent`s use, so when the shell arrives and the route's own loading screen takes over,
     nothing moves.
   - Reduced motion: the pulse stops (`motion-reduce:[&_[data-slot=skeleton]]:animate-none`), also
     added to the page wrapper in `shell/admin-layout.tsx`, so every route's own loading screen holds
     still too. Colours are the shell's tokens (`bg-sidebar`, `bg-background`, `bg-muted`), so it
     works in light and dark.
   - The staff console (`/platform`) and the full-screen editors (`/_editor`) do not use the admin
     sidebar, so they keep the old plain shape (`shell-pending-plain.tsx`).

2. **Fewer code files** (`apps/admin-spa/vite.config.ts`):
   - Rolldown `codeSplitting.groups` (Vite 8 builds with Rolldown, so this replaces Rollup's
     `manualChunks`/`experimentalMinChunkSize`): what the first load needs (`$initial`) now comes in
     `react`, `router` (@tanstack, nuqs), `ui` (base-ui, floating-ui, lucide, sonner, cmdk, motion,
     cva, clsx, tailwind-merge), `vendor` (other packages) and the app code (merged into the entry
     file). `charts` (recharts, d3) is one file that only chart pages load. Other lazy page code
     keeps Rolldown's own splitting.
   - The `/_admin` route's `component` and `pendingComponent` are no longer split out
     (`splitBehavior`), so the shell and the new placeholder come with the entry instead of a
     second round trip. Only its `errorComponent` stays lazy.
   - Vite's default `<link rel="modulepreload">` now covers the five first-load files (checked in
     the built `index.html`).

**Measured** (`vite build` of admin-spa only, same origin/dev commit a43d51b16, before → after;
first load = entry + `/_admin` shell + the page's component chunk, with their imports; gzip by Node zlib, same method before and after):

| | JS files | gzip |
|---|---|---|
| All JS in the build | 1,329 → 1,058 | 5,732 KB → 5,540 KB |
| Entry (static imports) | 187 → 6 | 628 KB → 688 KB (now includes the shell) |
| Home | 272 → 32 | 812 KB → 730 KB |
| Orders list | 317 → 76 | 919 KB → 834 KB |
| Order page | 476 → 217 | 1,805 KB → 1,709 KB |
| Products list | 281 → 39 | 845 KB → 765 KB |
| Product page | 332 → 88 | 963 KB → 877 KB |
| Customers list | 279 → 37 | 902 KB → 822 KB |
| Analytics | 267 → 32 | 798 KB → 723 KB |
| Blog post | 293 → 51 | 857 KB → 776 KB |

Build time was the same (~53 s).

**Tried and dropped:**
- One group per editor library (puck, lexical, tiptap, codemirror). Each group also pulled in
  the small modules it shares with other pages, so the Customers list loaded the whole page editor
  (1,084 KB instead of 902 KB).
- An `entriesAware` group to merge the small lazy chunks (259 files in all). It merged the route
  chunks too and made the entry bigger. Not worth the risk.

**Not done:** preloading the current route's chunk from `index.html`. Another helper owns
`index.html` and `main.tsx` right now. The router still fetches the page chunk as soon as the entry
runs, and `defaultPreload: 'intent'` covers later navigation.

**Checks:** `vitest run src/lib/pending-shape.test.ts src/pages/shell-pending.test.tsx`: 9 passed.
`tsc --noEmit -p .` (TS 7): clean. `biome check` on the changed files: clean (vite.config.ts already
had formatter complaints on older lines; I did not reformat them). Not looked at in a browser.

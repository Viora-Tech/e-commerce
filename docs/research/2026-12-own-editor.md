# Our own theme and page editor: should we drop Puck? (Dec 2026)

Status: research only. Written 24 Dec 2026 on branch `rust-move`. This changes no product code.

**Recommendation: build our own editor and drop Puck. Do not fork Puck, and do not adopt Instatic.**
We take ideas from Instatic (MIT) and Puck (MIT). Where we adapt code from either, we keep their
licence notice. The saved theme data stays exactly as it is today, so **no data migration is needed**.

Why this is safe now:
- Puck already does much less for us than it seems. Since 6 Dec the canvas for every theme is the
  real store page inside an iframe (`use-store-canvas.ts`, `LiquidDesignMode`). Puck's own drawn
  canvas is hidden behind ⋯ → More.
- What Puck still gives us is its state store and undo history, field rendering (`AutoField`), and
  the TypeScript type `ComponentConfig`. We already override most of its fields.
- All three are small to own. Owning them removes about 250 KB gzip of editor code and a
  whole-document re-index on every edit.

## 1. The candidates

| Candidate | Licence (checked) | Activity (24 Dec 2026) | What we take | Risks |
|---|---|---|---|---|
| **Puck** [puckeditor/puck](https://github.com/puckeditor/puck) | MIT (repo LICENSE, GitHub API `MIT`) | 13.9k stars. v0.24.3 on 14 Dec. One main author (chrisvxd, 1,730 commits; next is 197) | Its data shape (we keep it). Ideas: the fields API (`fields`, `resolveData`, slots as `props.content`), `walkTree`, overlay portals | Still 0.x, so breaking changes are allowed. 0.24 broke our inspector without warning (see `docs/handoff/changes/2026-11-20-puck-0-24.md`). 0.24.1 depends on `@puckeditor/cli: "latest"`, a canary build that comes in without a pinned version (a supply-chain risk) |
| **Instatic** [CoreBunch/Instatic](https://github.com/CoreBunch/Instatic) | MIT (repo LICENSE). Its vendored `pixel-art-icons` is a generated subset: check that licence before copying any icon | 9.2k stars. **v1.0.0 on 18 Dec** (stable plugin SDK). Last commit 18 Dec. Bus factor is still 1 (DavidBabinec, 1,353 commits; next is 14) | Ideas, and adapted code with notice: patch-based undo, one iframe per breakpoint, the overlay RAF loop, inline `contentEditable` text, auto-detected dynamic "holes", hashed CSS | It is a whole CMS, not an editor library. One site per server, its own login, and the admin cannot be framed (see the Nov evaluation). Too big to embed |
| **"mochi-dev"** | No licence. It is not open source | n/a | Nothing. Per the owner, it is only proof that a builder can be built from scratch | See the licence note below |

**About "mochi-dev".** There is no public editor project by that name. The GitHub org `mochi-dev`
has 0 public repositories, and the search hits are unrelated projects. The owner says it is only an
example that a website builder can be built in-house, so it is not evaluated here as a source.

One fact matters for licensing. A folder named `mochi-dev` exists inside the owner's archive
`E:\Work\2-WebProdigies-2026-10-30.zip`. It is a private Web Prodigies app (`"private": true`, no
LICENSE). Its code belongs to whoever owns that work. **Copy no code from it into Koomerce**
unless that ownership is clearly ours in writing.

### What changed in Instatic since v0.0.21

v0.0.22 (16 Nov), v0.0.23 (22 Nov), v0.0.24 (24 Nov) and **v1.0.0 (18 Dec)**:

- **Stable plugin SDK** on npm (`@instatic-cms/plugin-sdk`). This fixes our Nov complaint that the
  SDK was not published.
- **Member accounts, a user directory and transactional email.** Still one site per server. There
  is **still no SSO and no multi-tenant support**, and the architecture doc says nothing about either.
- **SEO:** page settings now have the search title, description, canonical URL, social cards and
  structured data. This fixes a Nov blocker.
- **Branches with a branch review**, and a CLI and MCP for outside agents.
- **Reusable fragments and themes**, a canvas style inspector, and conditional visibility.
- Publisher fixes:
  - stored runtime assets of old versions are pruned;
  - 304 answers for static files;
  - dynamic fragments survive a row publish;
  - images are sized for their column.
- **Many security advisories** across 0.0.23 and 1.0:
  - plugin secrets, plugin hooks, plugin content access and pack ownership;
  - script builds that could read files outside the site;
  - custom roles that could reach tables they were never given.
  - The sandbox is serious, but it has been young.

The verdict does not change. Instatic is a strong source of ideas and a poor fit as our editor.

## 2. What each does better

| Area | Puck | Instatic | Ours today | Best idea to keep |
|---|---|---|---|---|
| Document model | One `Data` tree (`root`, `content`, `zones`, slots in props). Every dispatch rebuilds a flat `indexes` map of nodes and zones by walking the whole tree | `NodeTree { nodes: Record<id, node>, rootNodeId }`. Normalised, with O(1) lookups | Puck `Data`, stored per template row (`theme_template.sections`, `draft`) | Keep our stored tree. In memory, hold a normalised index and update it **only for the changed nodes** |
| Store | Zustand, one big slice | Zustand + `zustand-mutative` + `subscribeWithSelector`, auto-freeze | Puck store, read through `useGetPuck` and `createUsePuck` (28 call sites) | A small framework-free store: TS, Mutative patches, selector subscriptions |
| Undo | A **full app-state snapshot** per change (debounced 250 ms, no limit). Undo dispatches `set`, which re-walks the whole tree | **Patches** `[next, forward, inverse]`. Cost follows the size of the change. Inline typing becomes one entry | Puck's snapshots | Instatic's patch history, capped at 100, with typing merged into one entry |
| Canvas | Iframe through auto-frame, with parent styles copied in. It renders React blocks | One iframe per breakpoint with a React portal. CSS layers keep editor chrome and site CSS apart | **The real store page** in an iframe, updated with postMessage (`theme-design:text`, `:section`, `:refresh`). Text changes 1–5 ms, one section 74–130 ms | Keep ours: it is the most faithful, and it already works for Liquid themes. Add Instatic's side-by-side breakpoint frames as an option |
| Selection and overlays | Overlay portals | Rings drawn outside the iframe with `box-shadow`. One RAF loop that runs only when there is overlay work, with a read phase then a write phase | `liquid-design-overlay.ts`, first click selects (Shopify's rule) | Instatic's read/write RAF loop |
| Drag and drop | `@dnd-kit` 0.4 (pre-1.0), across the whole canvas | `@dnd-kit/core` 6 for insert, move and wrap | Layers drag works. Dragging on the real-page canvas is not supported | The Layers tree drag first. Canvas drag later, as insert lines between sections (Shopify does not drag on its canvas either) |
| Inline text | Tiptap rich text in the canvas | `contentEditable="plaintext-only"` on the real element, committed each keystroke, Escape reverts | Puck `RichtextField` (Tiptap) | Plain `contentEditable` on the real page for headings and buttons. Lexical (already ours in `packages/editor`) for rich text, loaded only when used. **Tiptap goes away** |
| Fields panel | `AutoField`, overridable per type | Its own inspectors | We already override object, array, colour, select, radio, richtext, image, video and more (`customize-*-field.tsx`) | Our own field registry, driven by the section schema |
| Publish | Not in scope | Bakes plain HTML and hashed CSS. Holes about 1.1 KB, versioned snapshot, atomic slot swap | Draft and publish rows, theme versions. The Rust storefront renders Liquid themes as plain HTML | Instatic's auto-detected holes and versioned publish, on the Rust renderer |

## 3. How we use Puck today (measured from the code)

- **Imports:** 136 imports of `@puckeditor/core` across 170 files.
  - Packages: `packages/blocks` 84, `apps/admin` 45, `apps/storefront` 6, `apps/storefront-hono` 1.
  - Most-used names: `ComponentConfig` ×82 (types only), `Fields` ×14, `useGetPuck` ×12,
    `Field` ×12, `PuckAction` ×8, `resolveAllData` ×6, `Data` ×6, `AutoField` ×5,
    `RichtextField` ×4, `Config` ×4, `Puck` ×3, `registerOverlayPortal` ×2, `RichTextMenu` ×2,
    `DropZone` ×1, `Overrides` ×1, `createUsePuck` ×1.
  - So **the `<Puck>` shell itself is mounted in only 3 places.** The rest are types and small helpers.
- **Admin editor code is already ours:**
  - `apps/admin/src/components/themes`: 326 files, about 34k lines. `customize/` alone is 263 files.
  - `apps/admin/src/lib/customize*`, `own-design-*` and related files: about 15k lines.
- **Blocks:** `packages/blocks/src` is about 74k lines of section and block components and configs.
- **What we ship for Puck** (`@puckeditor/core` 0.24.1 dist):
  - the main chunk is 533 KB raw / **103 KB gzip**;
  - a second chunk is 16 KB gzip;
  - its CSS is 15 KB gzip.
  - Puck also pulls in Tiptap + ProseMirror (about 100 KB gzip), `@dnd-kit` 0.4, Radix popover,
    `@tanstack/react-virtual`, `happy-dom`, `object-hash` and `flat`.
  - **That is roughly 230–260 KB gzip of editor framework before any of our code.**
  - This is an estimate from the dist files. No build was run.
- **Data size is not the problem.** In the Waimers backup (`Koomerce-backups/waimers-native-v2-pages/b8/after`):

  | Waimers template | Size | Contents |
  |---|---|---|
  | Home | 39 KB | 19 sections, 9 levels deep |
  | Header | 2.5 KB | |
  | Footer | 10.7 KB | |

  The cost is Puck re-walking the tree, copying it for history, and React re-rendering on each
  edit. It is not the size of the JSON.
- **Known pain points (repo docs):**
  - **Puck upgrades break our overrides without warning.** 0.24 changed `children` in the `fields`
    override, which would have silently broken the Basic/Advanced tabs and click-to-field.
  - **Puck was mounted twice** on open, which flashed the screen and dropped state (fixed
    10 Oct, `2026-10-10-builder-editor-loads-once.md`).
  - **A 330 ms admin long task while typing** was never profiled (`2026-12-13-editor-canvas-section-updates.md`).
  - **Two canvases to keep in step:** the real store page and Puck's drawn canvas.
  - **Dragging on the real-page canvas does not work.**
  - **Our own (React) sections cannot be drawn by the Rust storefront.**
    `apps/storefront-rs/src/pages/render/mod.rs` hands any page with "one of our own sections"
    back to Next. That is the biggest structural problem: see §5.

## 4. Recommended architecture

```
packages/editor-core      plain TypeScript, no framework (works with React today, Solid later)
  doc.ts          stored tree <-> normalised index (nodes by id, parent, children); updates
                  only the changed nodes
  ops.ts          insert / move / remove / duplicate / setProps / setRootProps; each returns
                  Mutative patches
  history.ts      patch undo/redo, max 100 entries, typing merged into one entry, Escape reverts
  store.ts        signals-style store: get, subscribe(selector), batch
  schema.ts       section schema -> field list (one format for our sections and Liquid {% schema %})
  bridge.ts       postMessage protocol with the canvas frame (today's theme-design:* messages, typed)
  publish.ts      draft -> version; auto-detect dynamic holes (Instatic idea)

apps/admin (Vite SPA, React + shadcn)
  editor/shell    top bar, left rail (sections / layers / apps / theme settings), right inspector
  editor/fields   our existing customize-*-field components, moved to a field registry
  editor/canvas   iframe of the real store page in design mode; overlays drawn outside the frame

apps/storefront-rs
  design mode     renders the draft; renders ONE section on request (?section_id=, like
                  Shopify's Section Rendering API); swaps text nodes for instant typing
```

Rules that make it fast:

1. **The canvas is the storefront itself.** The admin never renders store sections. Today this
   works on Next. Later the Rust storefront renders them, so the editor admin stays small.
2. **Normalised in memory, unchanged on disk.** We load `TemplateData` and index it once. Each op
   touches only its own nodes. We save the same `{type, props:{id,…}}` tree we save today.
3. **Patch undo.** Undo cost follows the size of the change. No full-document copies.
4. **Selector subscriptions.** Each field subscribes to its own prop path. Typing in one field
   re-renders only that field. This is how we kill the 330 ms task.
5. **Refs and RAF during pointer moves.** The store is written once when the drag ends.
6. **Lazy load the heavy parts:**
   - Lexical, the code editor (CodeMirror) and the colour picker load on first use;
   - the editor route is its own chunk.
7. **Overlays live outside the iframe.** One RAF loop with a read phase and a write phase, and it
   runs only while something moves.
8. **The core has no framework.** The Solid trial branch can reuse `editor-core` and swap only
   the shell.

### Keeping saved data compatible

- `theme_template.sections` / `draft`, `theme_version.sections`, the `LiquidSection` type for
  imported themes, the `root:header` / `root:footer` zones and slots in `props.content` all
  **stay as they are**.
- `ComponentConfig` (types only) becomes our own `SectionDef` type with the same field keys
  (`fields`, `defaultProps`, `resolveData`). So the 82 block configs change only their import line,
  and a codemod can do that.
- `resolveAllData` gets its own small version (`walkTree` + `resolveData`). It must keep the
  0.24 behaviour of resolving each node only once.
- Storefront `Render` usage (`template-render.tsx`, `editor-section-render.tsx`,
  `later-blocks.tsx`, `storefront-hono/product-page.ts`) moves to our own renderer while Next
  still draws these pages.
- **Migration plan: none for data.** For code, both editors run behind a per-store switch
  (`editor: puck | own`) until the new one reaches parity. Then Puck is removed.

## 5. The bigger question: who renders our own sections?

The owner's direction is a storefront rendered by Rust as plain HTML with small islands. Our own
sections are React components in `packages/blocks`, so today Rust skips any page that uses one.

There are two ways out:

- **A. Our own sections become Liquid sections**, with `{% schema %}`, rendered by the Rust Liquid
  engine we already have (`apps/storefront-rs/src/liquid`).
  - Islands such as cart, carousel and the reviews widget stay as small scripts, like
    `islands.js` and `main-product-island.js` today.
  - Then the editor handles only **one kind of section**: our themes and imported Shopify themes
    behave the same way, with schema-driven fields and a Liquid render.
  - **Recommended.** This is Shopify's model, and our design-mode bridge already speaks it
    (`shopify:section:load`, …).
- B. Keep React sections and render them in Node next to Rust.
  - This keeps a Node page server alive just for themes, which defeats the 14 MB vs 120 MB win.

A is a port of `packages/blocks` (about 74k lines, though much of it is configs and tests). It is
the largest single item, and it can go section by section, starting with the Waimers home page.
It is a separate track from the editor shell. The new editor works with both renderers because it
only talks to the frame.

## 6. Features in phases

| Phase | What | Done when |
|---|---|---|
| 0 | `editor-core`: doc index, ops, patch history, store, bridge types; unit tests ported from `customize-doc.test.ts`, `own-design-frame` tests | Same saved JSON round-trips byte-for-byte on every Waimers template backup |
| 1 | Shell in today's admin (React, shadcn): top bar, sections/layers tree with drag, inspector using our existing field components, theme settings, undo/redo, keyboard shortcuts, autosave to drafts; canvas = real store page (already built) | Owner can edit Waimers home/header/footer end-to-end with Puck turned off for that store |
| 2 | Inline text on canvas (`contentEditable` for headings/buttons, Lexical for rich text), add-section popover + insert lines, app blocks and embeds, dynamic sources, copy to pages, version history, AI panel hooks | Parity checklist from `customize/` tests passes; Puck removed from admin bundle |
| 3 | Responsive preview: desktop / tablet / mobile frames, optional side-by-side (Instatic idea); per-breakpoint settings where a schema asks for them | Three frames open together without jank on Waimers home |
| 4 | Liquid themes in the same editor (imported themes already use `LiquidSection` + design mode; move them onto the same core) | One editor for both theme kinds |
| 5 | Our sections as Liquid on Rust (track A above), section by section; Rust design-mode single-section render | Waimers pages render fully in Rust, no Next skip |
| 6 | Publish: versioned snapshot, auto-detected holes for live data (stock, cart, recommendations), hashed CSS per used section | Published page has no framework JS; holes about 1 KB runtime |
| 7 | Move the shell into the Vite SPA when the admin moves; Solid trial reuses `editor-core` | Editor runs in the SPA |

## 7. Performance targets

| Measure | Today (known) | Target |
|---|---|---|
| Editor framework JS (gzip, before our fields) | About 230–260 KB (Puck + Tiptap + dnd-kit) | **≤ 40 KB** core + shell. Fields, Lexical and CodeMirror lazy |
| Typing in a text field → canvas | 1–5 ms in the frame, plus an unprofiled 330 ms admin long task | ≤ 16 ms end to end. No admin task over 50 ms |
| One non-text setting → canvas | 74–130 ms (Next dev), about 600 ms for product sections | ≤ 60 ms on Rust (warm) |
| Undo / redo | Re-walks the whole document | O(size of change), under 5 ms |
| Open editor → interactive | Not measured | ≤ 1.5 s on the owner's machine (warm) |
| Admin tab memory while editing | Not measured | ≤ 150 MB |

Measure these with the existing `[customize] canvas text|section N ms` logs, plus a long-task
observer. Do this before phase 1 starts, so the comparison is honest.

## 8. Effort at agent pace (honest)

| Work | Estimate |
|---|---|
| Phase 0 (core + tests) | 1–2 days |
| Phase 1 (shell at parity for Waimers) | 3–5 days. Most field components already exist; the work is rewiring them off `useGetPuck` |
| Phase 2 (full parity, Puck removed) | 4–6 days. `customize/` has many small features, and each one needs a check |
| Phase 3 (responsive frames) | 1–2 days |
| Phase 4 (Liquid themes on the same core) | 2–3 days. Design mode already exists |
| Phase 6 (publish + holes) | 3–5 days |
| Phase 7 (move into the SPA) | Rides along with the admin move |

- **Editor total (phases 0–4, 6): about 3–4 weeks of agent work, including the owner's checks.**
- **Phase 5 (our sections to Liquid on Rust)** is a separate track of **3–5 weeks**, done section
  by section. Waimers home comes first, in about a week.

These numbers assume one agent at a time on the editor, with the owner checking on localhost after
each phase. The real risk is parity on the many small Customize features, not the core.

## 9. Licence notes and traps

- **Puck: MIT.** When we adapt any Puck code (for example its `walkTree`, field-type ideas or
  `resolveAllData`), copy its MIT notice into a `THIRD_PARTY_NOTICES` entry and add a source
  comment. Ideas need no notice.
- **Instatic: MIT.** The same rule for adapted code: patch history, overlay loop, inline edit,
  hole runtime.
  - Its vendored `pixel-art-icons` is a generated subset. Check that licence before using any icon.
  - It bundles QuickJS and other parts. Do not copy those.
- **Tiptap:** the core is MIT, but its Pro extensions are paid. This trap goes away, because we
  drop Tiptap and use our own Lexical (MIT).
- **`@dnd-kit`:** MIT. If we still need drag, use stable `@dnd-kit/core` 6. Avoid the 0.x
  packages Puck pulls in.
- **Puck 0.24.1 depends on `@puckeditor/cli` at `latest`**, a canary build that comes in without
  a pinned version. Until Puck is removed, pin it through `overrides`, or check every lockfile change.
- **The "mochi-dev" folder** in `E:\Work\2-WebProdigies-2026-10-30.zip` is private Web Prodigies
  code with no licence. Copy nothing from it.

## 10. Recommendation in one paragraph

- **Build our own editor.**
  - The saved data stays exactly the same, so there is no migration risk.
  - Our admin already owns about 50k lines of editor UI.
  - Puck now gives us only a store, an undo history and field glue, and those cost about 250 KB
    gzip and a whole-tree walk per edit.
- **A fork of Puck** would keep its weight and its 0.x churn.
- **Instatic** is a full CMS that cannot be framed and has no multi-tenancy.
- **Plan:**
  - Start with a framework-free `editor-core`, so the React SPA uses it now and a Solid trial can
    reuse it later.
  - Ship it behind a per-store switch until it matches Puck, then remove Puck.
  - In parallel, move our own sections to Liquid sections on the Rust storefront, so a theme page
    no longer needs Node at all.

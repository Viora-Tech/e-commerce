# MiniJinja engine for one-file section themes (25 Dec 2026, branch rust-move) — IN PROGRESS

Owner decision 25 Dec: MiniJinja with the one-file section layout (`docs/theme-format.md`) is the
main theme engine; the Rust Liquid engine stays for uploaded Shopify themes until converted, and
as fallback. Nothing is live; nothing changes for shops.

## Done (paused at the owner's "one helper only")

- `apps/storefront-rs/src/jinja/front_matter.rs`, `section_file.rs`: Rust port of
  `packages/theme-format` (front matter grammar, same messages and UTF-16 columns, body/style
  split, CSS scoping). Shared fixtures `packages/theme-format/test/fixtures/cases.json`
  (inputs in `inputs.ts`, regenerate with `bun test/fixtures/generate.ts`): TS test
  `fixtures.test.ts` and Rust `jinja::tests` both pass (9 front-matter cases, 11 files incl. the 4
  doc examples, 7 CSS cases, 4 scope classes).
- Engine pieces written and compiling, not yet wired into the page path or tested:
  `env.rs` (escaping like Liquid, trim/lstrip, Chainable undefined, fuel 5M + recursion 64,
  `include "x" with y` rewrite, every non-Jinja filter name runs the Liquid filter's Rust code,
  unknown methods `x.money()` → Liquid filter, `image.size(w)`, `list.first(n)`, `t("key")`,
  `lines_to_br`), `values.rs` (Liquid values/drops as lazy MiniJinja objects), `theme.rs`
  (one environment per theme version, LRU 8, problems/broken sections kept), `render.rs`
  (typed settings via the page's SettingValues, blocks with `attrs`, section object, page
  data loop, budget, trace, wrapper, page CSS), `store.rs` (our own themes from `theme_file`,
  marker file `config/theme.json` = `{"format":"section"}`, no migration).
- Tiny hooks: `Engine::filter_names`, `ThemeBundle::text_files`, `PageRender::note` pub(crate),
  `mod jinja` in main.rs, `minijinja = 3.1` (serde, fuel, loop_controls) in Cargo.toml.

## For the converter helper

Loader input = `docs/theme-format.md` exactly. Write `sections/<name>.section` (and
`parts/<name>.part`) as `theme_file` rows of the theme; a `.section` next to the `.liquid` of the
same name takes over that section on the page (mixed pages). Template items stay
`LiquidSection` with `props.sectionType = <name>` and settings as props by key.

## Left (in order)

1. Wire into `src/pages/render/mod.rs` (`render_group` branch, native bundle fallback,
   `page_head` CSS into `layout.head`) — mod.rs has another helper's uncommitted edits: stage
   only my hunk.
2. Unit tests per filter/object; sample theme (editor-bench sections + the spec's 3 examples)
   through the real page path on the local DB.
3. Perf vs Liquid on the same page (editor-bench baseline: MiniJinja ~3x faster).
4. `apps/storefront-rs/docs/jinja-engine.md`, row in `pages-progress.md`.

# MiniJinja engine for one-file section themes (25 Dec 2026, branch rust-move)

Owner decision 25 Dec: MiniJinja with the one-file section layout (`docs/theme-format.md`) is the
main theme engine; the Rust Liquid engine stays for uploaded Shopify themes until converted, and
as fallback. Nothing is live; nothing changes for shops. Full guide:
`apps/storefront-rs/docs/jinja-engine.md`.

## What is done

- `apps/storefront-rs/src/jinja/**`: front-matter parser (line-for-line port of
  `packages/theme-format`, same errors and columns, shared fixtures
  `packages/theme-format/test/fixtures/cases.json`), section file split + CSS scoping, the
  MiniJinja environment (Liquid-style escaping, every Liquid filter by name running the same Rust
  code, `t()`, `blank`/`empty`/`nil` tests, fuel 5M, recursion 64), lazy page values, one compiled
  environment per theme version (LRU 8), own-theme loader from `theme_file` (marker
  `config/theme.json` = `{"format":"section"}`, no migration).
- Wired into `src/pages/render/mod.rs` (only these lines): a section with a
  `sections/<type>.section` draws with MiniJinja, others with Liquid (mixed pages work); a theme
  with no Liquid layout loads as a one-file theme; `theme.css` + scoped CSS of the page's section
  types go into the head. Same head, JSON-LD, islands and document as before. A parity-only header
  `x-rs-theme: <id>` (only with `RS_PAGES_FORCE`) draws another theme of the store.
- Sample theme `apps/storefront-rs/themes/sample/` (the spec's 4 examples + editor-bench sections
  in the one-file format) and `themes/bench/` (editor-bench in both forms).

## Checks (25 Dec)

- `cargo test jinja::`: 24 pass (3 parity tests against the TS parser fixtures, 21 engine tests).
  TS: `packages/theme-format` vitest 21 pass.
- Editor-bench page (6 sections, 12 cards): MiniJinja prints the same bytes as Liquid, section by
  section (`bench_page_is_byte_equal_to_liquid`).
- Real page path on LOCAL data (`tools/jinja_page/run.py`, release server, forced mode): the
  sample theme's home page draws all 8 sections with the real catalogue, scoped CSS in the head,
  no failed section; the added rows were removed and counts match before/after.
- Speed (release, same page, same data, `bench_against_liquid`), median per page, the machine was
  busy with other builds so numbers move between runs:
  - warm page: Liquid 239 to 397 µs, MiniJinja 165 to 276 µs → about 1.45× faster;
  - own theme (typed from the settings block, no Shopify schema): about 1.7× faster;
  - one section (product grid): about 1.4× faster; cold (new theme version): 1.1 to 1.4×.
  - The editor-bench prototype showed 3.2×; the gap is smaller here because our Liquid engine got
    faster since (459 → ~240 µs) and MiniJinja calls our Liquid filters through a bridge so both
    print the same bytes. Over HTTP the sample home page takes ~36 ms median (whole document).

## Agreed with the converter helper

- `preserve_order` is ON: named arguments keep their written order (`image_tag(width=.., class=..)`).
- Money filters, `json`, richtext/html settings and `t("..._html")` are safe (no `| safe`). URL
  filters are escaped like text (`&` → `&amp;`, same for browsers): write no `| escape` / `| safe`.
- Tests `blank`, `empty`, `nil` exist (`{% if x is blank %}`).
- A converted section (its `.liquid` with `{% schema %}` still in the theme) is typed by the
  Shopify schema through `section_object`; values are those Liquid sees. Settings by name,
  `section.settings.x` also works; blocks have `.attrs` (= `shopify_attributes`).
- Converted themes keep Shopify's wrapper (`shopify-section-<id>`, class `shopify-section`) plus
  ` s-<type>`; own themes get `<div id="section-<id>" class="s-<type>">`.
- Loader input = `docs/theme-format.md` exactly; `sections/<name>.section`, `parts/<name>.part`
  as `theme_file` rows; template items stay `LiquidSection` with `props.sectionType`.

## Left

- Call `jinja::theme::invalidate(theme_id)` from the publish / store-changes listener (today a
  new version is picked up by the version key on the next request; the call only frees memory
  sooner).
- `/theme-assets/<id>/theme.css` for own themes is served by Next's asset route today; check it
  when own themes get their own route in Rust.
- Speed: the filter bridge builds a Liquid context per call; a direct path for the hot filters
  (`money`, `image_url`, `escape`) would bring the gap closer to the prototype's 3×.

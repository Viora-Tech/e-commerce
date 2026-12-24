# Editor bench: Liquid vs MiniJinja (rust-move, nothing live)

- New crate `apps/editor-bench` (Rust, axum, port 4700): a tiny theme editor that renders the
  same Waimers-like home page (header, hero, 12-product grid, collection list, rich text,
  footer) with our Rust Liquid engine and with MiniJinja 3.1, times both and checks the HTML is
  byte-equal. Owner request 24 Dec: "two versions of the online editor, compare speed, then decide".
- Our Liquid engine is compiled from `apps/storefront-rs/src/liquid` as is (`#[path]` modules);
  `storefront-rs` itself is unchanged.
- Liquid copy = Shopify layout (`{% schema %}`, `section.settings.x`, snippets). MiniJinja copy =
  the owner's new one-file layout: front matter with short settings, short names, autoescape,
  no whitespace dashes, `image.size(1600)`, `<style>` in the same file. README shows one section
  in both.
- Result on the owner's PC (release, medians): MiniJinja ~3.2x faster on a warm page render
  (144 µs vs 459 µs), ~2.9x on a one-section re-render, ~3.5x cold; same memory; 4.7x fewer
  allocations. `check`: 122/122 setting variations byte-equal.
- New crate dependency: `minijinja` 3.1.0 (Apache-2.0), row added to `docs/open-source-radar.md`.
- Run: `cd apps/editor-bench && cargo run --release` (editor) or `-- bench` (table). No DB needed
  (`data/fixture.json` from the local DB). Nothing deployed, no Dockerfile.

# editor-bench: progress

Done (24 Dec 2026):
1. Same page in both languages (6 sections, product card snippet), shared fixture, byte-equal check.
2. Editor UI on :4700 with tabs, section list (select, reorder, hide), settings, blocks, code view,
   live preview with one-section swap, timing bar, Benchmark dialog.
3. CLI: `bench [N]`, `check` (122 variations, all byte-equal), `html`.
4. MiniJinja copy in the owner's one-file layout (front matter, short names, autoescape).

Left, if the owner picks MiniJinja for our own themes:
- Decide the front-matter format for real (blocks with their own setting kinds, nested groups,
  translations of labels), and write a spec for theme authors.
- A loader for theme files from the DB/R2 instead of `include_str!`, and template caching per theme
  version (like `engine_for` in storefront-rs).
- Port the real theme sections (Blocks theme) and run the same check against the TS storefront.
- Optional: try MiniJinja `speedups` feature, and profile our Liquid engine (clock check per node,
  string copies) to see how much of the 3x gap tuning can win back for imported themes.

# Liquid engine speed (Rust storefront, rust-move only)

- `apps/storefront-rs/src/liquid/` renders the same HTML ~2.5× faster on the editor-bench page
  (warm 244 → 97 µs, MiniJinja 74 µs; product grid 146 → 53 µs, MiniJinja 47 µs) and 1.67× faster
  on the real Waimers theme sections (49.0 → 29.3 ms for 111 sections). Allocations per page
  3,645 → 1,249.
- No output change: 174 tests, parity corpora reports identical to before, real-theme parity
  report identical, editor-bench check 122/122.
- New dependency `foldhash` (storefront-rs and editor-bench, which compiles src/liquid by path).
- New `src/liquid/fragment.rs`: fragment cache API + tests, not used by page serving yet.
- `parity_real` can time sections: `LIQUID_TIME_REPEAT=30`.
- Details and the step table: `apps/storefront-rs/docs/liquid-performance.md`.

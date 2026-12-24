# Page data parity (TypeScript vs Rust)

Checks that `src/pages/data` (Rust) builds the same Liquid page context as
`packages/core/src/theme-import` (Next). Local database only.

1. Dump the TypeScript contexts (run from a folder without a `.env`, Bun loads one):

       DATABASE_URL=postgres://app:app@localhost:5432/commerce \
         bun <repo>/apps/storefront-rs/tools/data_parity/dump.ts --out <dir> [--market <id> --label jp] [--only product]

   Cases: home, 404, every active product, every collection with sorts, filters and paging,
   pages, blogs and articles, searches, an empty cart and a two-line cart. Each case runs in a
   transaction that is rolled back (Next's `getCart` reprices an open cart).

2. Build and compare in Rust:

       cargo run --release -- <dir>/default [--show 8] [--write <dir>] [--only collection]

   Prints the differences per case, then cases/equal and time per context by page type.
   `PAGE_DATA_TRACE=1` prints every query's time. The runner includes `src/pages/data` by
   path (the storefront is a binary crate) and uses one deadpool connection, like the server.

`gen_names.ts` regenerates `src/pages/data/names.rs` (country, language and currency names
from Bun's ICU) when `@commerce/money` currencies change.

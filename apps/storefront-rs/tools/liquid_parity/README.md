# Liquid parity harness

Checks that the Rust Liquid engine (`apps/storefront-rs/src/liquid`) prints the same HTML as the
TypeScript theme engine (`packages/core/src/theme-import/engine.ts`).

1. TS renders each corpus and writes `<name>.cases.json` + `<name>.expected.json` (run from the repo root):

   ```sh
   OUT=/some/scratch/dir
   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts generic $OUT
   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts theme      theme-dump.json $OUT
   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts theme-core theme-dump.json $OUT
   ```

2. Rust renders the same and diffs (from `apps/storefront-rs`):

   ```sh
   LIQUID_PARITY_DIR=$OUT cargo test --release liquid::parity -- --nocapture
   ```

   It prints `PARITY <name>: pass/total`, splits failures into "reached a stub" (not ported yet)
   and "no stub" (engine bug), and writes `<name>.report.json`.

Real page data (`real`, local database, read-only):

```sh
DATABASE_URL=postgres://app:app@localhost:5432/commerce TZ=UTC bun apps/storefront-rs/tools/liquid_parity/real-data.ts $OUT
LIQUID_PARITY_DIR=$OUT cargo test --release parity_real -- --nocapture
```

It renders the store's own theme sections (product template on 10 products, collection template
on every collection, header and footer groups on the home page), the theme's product cards, and
probe sections walking the resource drops, with TS's real drops over `storeLiquidData` and with
Rust's `liquid::drops` over `pages::data`. Run `real-data.ts` from a folder without a `.env`.

Corpora:

- `generic` (`generic-cases.ts`): small cases, one Liquid rule each.
- `theme` (`theme-cases.ts`): every section, theme block, snippet and layout file of a theme, with
  one fixed fake context (schema defaults, first preset's blocks, a fake product and collection).
- `theme-core`: the same files, with the Shopify filters and tags Rust still stubs stubbed the same
  way on the TS side, so the engine core is checked on real theme code today.

A theme dump is a JSON array `[{ "path": "sections/x.liquid", "body": "..." }]`. Make it from the
local database (read-only) with `psql`: the `theme_file` rows (path, body) of one theme, inside a
transaction that first runs `select set_config('app.store_id', '<store id>', true)`.

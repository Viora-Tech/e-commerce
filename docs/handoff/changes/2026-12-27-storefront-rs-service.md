# storefront-rs as its own test service (27 Dec)

- `apps/storefront-rs/Dockerfile` builds from the repo root and touches `src/main.rs` so cargo
  compiles the real program, not the empty dependency-layer placeholder; a size check fails the
  build if the binary is tiny.
- `.github/workflows/platform-koomerce.yml` gains `build-storefront-rs` (watches only
  `apps/storefront-rs/**`) and the deploy step waits for it.
- Deploy dashboard: service `storefront-rs` (port 4600, 0.5 vCPU / 512 MB) for comparing the Rust
  shop with www.waimers.in. No shopper traffic goes to it; Next stays the live shop.
- admin-spa and api-rs lowered to 0.5 vCPU each (both idle at about 0%) to stay under the 8 CPU
  project limit.

- Fix (#1981 build failed): the image copies `crates/commerce-rules` and builds inside
  `/src/apps/storefront-rs`, so the `../../crates/commerce-rules` path dependency resolves; the
  workflow also rebuilds storefront-rs when `crates/**` changes.

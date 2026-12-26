# api-rs: content round 11 (unswept)

Branch rust-move only. Rust now answers, unswept:

- documents.save, documents.reset
- storeData.overview, storeData.requestExport (hands back with no BullMQ connection)
- shortLinks.trend
- themes.templates.get, themes.templates.sources

Files: apps/api-rs/src/procs/kit_writes_content11.rs, kit_writes_content6.rs (template reads),
kit_routes_writes.rs (routes between `// content round 11` and `// c11-routes` / `// c11-arms`),
zod programs in_c11_*.json, sweep section `content11` in apps/api-rs/tools/parity_writes.ts.

Left on TS: see apps/api-rs/docs/plan.md, "Content writes, round 11".

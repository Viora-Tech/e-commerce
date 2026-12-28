# worker-rs image and deploy job (27 Dec)

- `apps/worker-rs/Dockerfile`: same shape as storefront-rs (repo-root context, commerce-rules
  path crate, deps layer, `touch src/main.rs` + size check, distroless nonroot). Copies `lua/`
  (BullMQ scripts compiled in). `CMD ["run"]`; no HTTP port, no healthcheck (a worker).
- `.github/workflows/platform-koomerce.yml`: `worker-rs` output, WATCH `apps/worker-rs/** crates/**`,
  job `build-worker-rs` -> `ghcr.io/viora-tech/e-commerce-worker-rs:<sha>`, in the deploy job's
  `needs` and `BUILT`.
- Safe to run: with `RUST_WORKER_JOBS` empty it only waits on `{system}-sweeps-rs`. A job moves
  only when its name is set on BOTH workers (docs/plan.md). The TS render step (RENDER_CMD) is not
  in the image, so message-sending jobs stay on the TS worker.
- Before the first release with this: create the `worker-rs` service in the deploy dashboard
  (worker type, 0.5 vCPU / 256-512 MB, DATABASE_URL / REDIS_URL / SETTINGS_SECRET /
  STOREFRONT_URL linked, RUST_WORKER_JOBS empty).

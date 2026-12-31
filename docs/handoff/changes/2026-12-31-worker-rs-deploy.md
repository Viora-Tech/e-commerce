# worker-rs joins the release deploy (31 Dec 2026)

- `.github/workflows/platform-koomerce.yml`: the deploy job now waits for `build-worker-rs` and
  sends `worker-rs` to the deploy hook when its image was built.
- The worker-rs service exists on the platform (0.5 vCPU, 512 MB, nine shared-variable links,
  `RUST_WORKER_JOBS` unset so it runs no jobs). Valkey's CPU limit went from 1 to 0.5 vCPU to make
  room (it uses about 0.04); that takes effect on valkey's next restart.
- worker-rs is only rebuilt when `apps/worker-rs/**` or `crates/**` change, so a release that
  doesn't touch them leaves the service on its current image.

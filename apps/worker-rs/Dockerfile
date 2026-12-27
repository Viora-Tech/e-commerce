# syntax=docker/dockerfile:1.7
#
# Image for worker-rs: the Rust background worker (BullMQ-compatible, same Dragonfly queues and
# Postgres as apps/worker). It runs ONLY the jobs named in RUST_WORKER_JOBS (set on both workers,
# see docs/plan.md); with it empty it waits on `{system}-sweeps-rs` and does nothing.
# No HTTP port: the platform runs it as a worker. Message rendering (RENDER_CMD, the TS render
# step) is not in this image, so jobs that send messages stay on the TS worker for now.
#
# Build with the REPO ROOT as the context (as the deploy platform does):
#   docker build -f apps/worker-rs/Dockerfile -t koomerce/worker-rs .
#
# Runtime env: DATABASE_URL, REDIS_URL (the same Redis as apps/worker), SETTINGS_SECRET
# (+ SETTINGS_SECRET_PREVIOUS), STOREFRONT_URL, RUST_WORKER_JOBS, optional BULL_PREFIX, POOL.

# --- Build ---------------------------------------------------------------------------------
FROM rust:1-slim-bookworm AS builder
# Keep the repo layout: Cargo.toml points at ../../crates/commerce-rules.
WORKDIR /src/apps/worker-rs
COPY crates/commerce-rules /src/crates/commerce-rules
# Dependencies first, in their own layer: a source change does not rebuild them.
COPY apps/worker-rs/Cargo.toml apps/worker-rs/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
  && cargo build --release --locked \
  && rm -rf src target/release/deps/worker_rs* target/release/worker-rs*
# BullMQ's Lua scripts are compiled in (include_str! of ../../lua from src/bull).
COPY apps/worker-rs/lua ./lua
COPY apps/worker-rs/src ./src
# COPY keeps the checkout's older file times: touch main.rs or cargo keeps the empty placeholder.
RUN touch src/main.rs && cargo build --release --locked && strip target/release/worker-rs \
  && test "$(stat -c%s target/release/worker-rs)" -gt 3000000

# --- Run: glibc + CA certs only, no shell, non-root -----------------------------------------
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=builder /src/apps/worker-rs/target/release/worker-rs /usr/local/bin/worker-rs
USER nonroot:nonroot
# SIGTERM (docker stop) lets running jobs finish before the process exits.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/worker-rs"]
CMD ["run"]

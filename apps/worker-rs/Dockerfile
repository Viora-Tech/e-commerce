# syntax=docker/dockerfile:1.7
#
# Image for worker-rs: the Rust background worker (BullMQ-compatible, same Dragonfly queues and
# Postgres as apps/worker). It runs ONLY the jobs named in RUST_WORKER_JOBS (set on both workers,
# see docs/plan.md); with it empty it waits on `{system}-sweeps-rs` and does nothing.
# No HTTP port: the platform runs it as a worker.
#
# The TS render step (render/render.ts with money.ts and storage.ts: message HTML and payloads, the
# money sweeps' TS steps, app jobs, store storage; src/render.rs) ships inside the image as one
# bundled file run by a pinned Bun (render/build.ts), so jobs that need it can run from here too.
# Nothing turns a job on: RUST_WORKER_JOBS decides that, as before.
#
# Build with the REPO ROOT as the context (as the deploy platform does):
#   docker build -f apps/worker-rs/Dockerfile -t koomerce/worker-rs .
#
# Runtime env: DATABASE_URL, REDIS_URL (the same Redis as apps/worker), SETTINGS_SECRET
# (+ SETTINGS_SECRET_PREVIOUS), STOREFRONT_URL, RUST_WORKER_JOBS, optional BULL_PREFIX, POOL.
# The render step reads the same env as apps/worker for what it runs (ADMIN_URL, VAPID_*, the
# channel and storage settings); RENDER_* below point worker-rs at the bundled copy.

# --- Render step: bundle render.ts with the TS worker's production dependencies ---------------
# Same Bun as apps/worker (1.4.3), Debian so sharp's prebuilt glibc binaries match the run image.
FROM oven/bun:1.4.3-debian AS bun

FROM bun AS render-pruner
WORKDIR /repo
RUN bun add -g turbo@2.11.2
COPY . .
# The render step runs the TS worker's code (apps/worker/src, packages/*): its packages are the
# worker's, so the worker's pruned tree and lockfile are what it builds from.
RUN turbo prune @commerce/worker --docker

FROM bun AS render-builder
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=render-pruner /repo/out/json/ .
COPY --from=render-pruner /repo/out/bun.lock ./bun.lock
COPY patches ./patches
# Own cache id: this install is glibc, apps/worker's is musl.
RUN --mount=type=cache,id=commerce-bun-install-cache-debian,sharing=locked,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --production --backend=copyfile --cache-dir=/root/.bun/install/cache
COPY --from=render-pruner /repo/out/full/ .
# Root-only files the pruned tree leaves out: packages/core imports the config by relative path,
# and worker-rs has no package.json, so turbo prune does not carry its render folder.
COPY commerce.config.ts ./commerce.config.ts
COPY apps/worker-rs/render ./apps/worker-rs/render
# /out: render.js, node_modules/sharp (+ its @img/* and libvips), the invoice fonts, the pincode
# directory. The self-test answers one request with no database: the bundle loads (sharp included).
RUN bun --no-env-file apps/worker-rs/render/build.ts /out \
  && mkdir -p /out/fonts /out/data \
  && cp -r packages/invoices/fonts/. /out/fonts/ \
  && cp packages/shipping/data/pincode-directory.json.gz /out/data/ \
  && test -f /out/fonts/inter/Inter-Regular.ttf \
  && cd /tmp && echo '{"id":1,"op":"switchable"}' \
     | DATABASE_URL=postgres://none@127.0.0.1:1/none bun --no-env-file --no-install /out/render.js \
     | grep -q '"ok":true'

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
# The render step: Bun (one static-ish glibc binary) and the bundle with what it loads from disk.
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=render-builder /out /opt/render
# src/render.rs starts `$RENDER_CMD $RENDER_ARGS $RENDER_SCRIPT`. --no-env-file: no .env is read;
# --no-install: Bun never fetches a missing package at run time.
ENV RENDER_CMD=/usr/local/bin/bun \
    RENDER_ARGS="--no-env-file --no-install" \
    RENDER_SCRIPT=/opt/render/render.js \
    INVOICE_FONTS_DIR=/opt/render/fonts \
    PINCODE_DIRECTORY_PATH=/opt/render/data/pincode-directory.json.gz
USER nonroot:nonroot
# SIGTERM (docker stop) lets running jobs finish before the process exits.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/worker-rs"]
CMD ["run"]

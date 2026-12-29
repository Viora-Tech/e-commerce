# syntax=docker/dockerfile:1.7
#
# Image for api-rs: the Rust admin API (oRPC /api/rpc, auth reads, batch). The admin SPA image
# (apps/admin-spa/Dockerfile) sends /api/* here; a call Rust has not ported answers 501 +
# `x-api-rs: fallback` and the SPA server replays it on today's Next admin.
# Reached only from the admin-spa container (internal network, no Traefik route).
#
# Build with the REPO ROOT as the context (as the deploy platform does):
#   docker build -f apps/api-rs/Dockerfile -t koomerce/api-rs .
#
# Runtime env: DATABASE_URL (the `app` role), AUTH_SECRET (the admin's BETTER_AUTH secret),
# REDIS_URL, optional DATABASE_URL_OWNER, POOL. PORT 4640, BIND 0.0.0.0 here.

# --- Build ---------------------------------------------------------------------------------
FROM rust:1-slim-bookworm AS builder
# Keep the repo layout: Cargo.toml points at ../../crates/commerce-rules.
WORKDIR /src/apps/api-rs
COPY crates/commerce-rules /src/crates/commerce-rules
# Dependencies first, in their own layer: a source change does not rebuild them.
COPY apps/api-rs/Cargo.toml apps/api-rs/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
  && cargo build --release --locked \
  && rm -rf src target/release/deps/api_rs* target/release/api-rs*
COPY apps/api-rs/lua ./lua
COPY apps/api-rs/tools/ai_capture.json ./tools/ai_capture.json
COPY apps/api-rs/src ./src
# COPY keeps the checkout's older file times: touch main.rs or cargo keeps the empty placeholder.
RUN touch src/main.rs && cargo build --release --locked && strip target/release/api-rs \
  && test "$(stat -c%s target/release/api-rs)" -gt 5000000

# --- Run: glibc + CA certs only, no shell, non-root -----------------------------------------
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=builder /src/apps/api-rs/target/release/api-rs /usr/local/bin/api-rs
ENV PORT=4640 BIND=0.0.0.0
USER nonroot:nonroot
EXPOSE 4640
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/api-rs"]

# syntax=docker/dockerfile:1.7
#
# Image for api-rs: the Rust admin API (oRPC /api/rpc, auth reads, batch). The admin SPA image
# (apps/admin-spa/Dockerfile) sends /api/* here; a call Rust has not ported answers 501 +
# `x-api-rs: fallback` and the SPA server replays it on today's Next admin.
# Reached only from the admin-spa container (internal network, no Traefik route).
#
# Build with THIS FOLDER as the context (Cargo.toml, Cargo.lock, src/, lua/, tools/ai_capture.json):
#   docker build -t koomerce/api-rs apps/api-rs
#
# Runtime env: DATABASE_URL (the `app` role), AUTH_SECRET (the admin's BETTER_AUTH secret),
# REDIS_URL, optional DATABASE_URL_OWNER, POOL. PORT 4640, BIND 0.0.0.0 here.

# --- Build ---------------------------------------------------------------------------------
FROM rust:1-slim-bookworm AS builder
WORKDIR /src
# Dependencies first, in their own layer: a source change does not rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
  && cargo build --release --locked \
  && rm -rf src target/release/deps/api_rs* target/release/api-rs*
COPY lua ./lua
COPY tools/ai_capture.json ./tools/ai_capture.json
COPY src ./src
RUN cargo build --release --locked && strip target/release/api-rs

# --- Run: glibc + CA certs only, no shell, non-root -----------------------------------------
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=builder /src/target/release/api-rs /usr/local/bin/api-rs
ENV PORT=4640 BIND=0.0.0.0
USER nonroot:nonroot
EXPOSE 4640
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/api-rs"]

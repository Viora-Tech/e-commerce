# syntax=docker/dockerfile:1.7
#
# Image for storefront-rs: the Rust storefront server (robots.txt, sitemaps, Shopify JSON, llms,
# feeds). It sits behind the Next storefront, which forwards those paths here signed
# (`x-hono-forward`, apps/storefront/src/lib/storefront-rs) and answers itself on any failure.
# Reached only from the storefront container (internal network, no Traefik route).
#
# Build with the REPO ROOT as the context (as the deploy platform does):
#   docker build -f apps/storefront-rs/Dockerfile -t koomerce/storefront-rs .
#
# Runtime env: DATABASE_URL (the `app` role), DATABASE_URL_DIRECT when DATABASE_URL is pooled
# (LISTEN needs a real session), SETTINGS_SECRET (the storefront's), TRUSTED_PROXY (the
# storefront's), optional POOL, CACHE_SECS. See README.md.

# --- Build ---------------------------------------------------------------------------------
FROM rust:1-slim-bookworm AS builder
# Keep the repo layout: Cargo.toml points at ../../crates/commerce-rules.
WORKDIR /src/apps/storefront-rs
COPY crates/commerce-rules /src/crates/commerce-rules
# Dependencies first, in their own layer: a source change does not rebuild them.
COPY apps/storefront-rs/Cargo.toml apps/storefront-rs/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
  && cargo build --release --locked \
  && rm -rf src target/release/deps/storefront_rs* target/release/storefront-rs*
COPY apps/storefront-rs/src ./src
# COPY keeps the checkout's older file times: touch main.rs or cargo keeps the empty placeholder.
RUN touch src/main.rs && cargo build --release --locked && strip target/release/storefront-rs \
  && test "$(stat -c%s target/release/storefront-rs)" -gt 5000000

# --- Run: glibc + CA certs only, no shell, non-root -----------------------------------------
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=builder /src/apps/storefront-rs/target/release/storefront-rs /usr/local/bin/storefront-rs
ENV PORT=4600 BIND=0.0.0.0
USER nonroot:nonroot
EXPOSE 4600
# No curl in this image: the binary checks its own /healthz (200 once the database answers).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/usr/local/bin/storefront-rs", "healthcheck"]
# SIGTERM (docker stop) lets open requests finish before the process exits.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/storefront-rs"]

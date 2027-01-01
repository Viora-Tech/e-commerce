# syntax=docker/dockerfile:1.7
#
# Production image for @commerce/admin. Built by .github/workflows/release.yml in GitHub
# Actions on every push to `main` and pushed to ghcr.io/viora-tech/admin; the server only pulls
# it. See deploy/README.md and apps/docs/content/developer-docs/operations/deployment.mdx.
#
# Build from the MONOREPO ROOT (bun install needs the root lockfile and every workspace's
# package.json), e.g.:
#   docker build -f apps/admin/Dockerfile -t commerce-admin .

FROM oven/bun:1.3.11-alpine AS base
WORKDIR /repo
# turbo prune needs git to read the repo (workspace detection); ca-certificates for bun install.
RUN apk add --no-cache git ca-certificates

# --- Prune the monorepo down to what @commerce/admin actually needs -------------------------
FROM base AS pruner
RUN bun add -g turbo@2.11.2
COPY . .
# The screens both admins share live in apps/admin-spa/src/shared, with the packages they import
# listed in apps/admin-spa/package.json, so that workspace comes along.
RUN turbo prune @commerce/admin @commerce/admin-spa --docker

# --- Install dependencies against the pruned lockfile/package.json set ----------------------
FROM base AS installer
COPY --from=pruner /repo/out/json/ .
# bunfig.toml / bun.lock's patchedDependencies (e.g. patches/cobe@2.0.1.patch, when present)
# must travel with the pruned tree so bun applies them during install.
COPY --from=pruner /repo/out/bun.lock ./bun.lock
COPY patches ./patches
# bun's download cache lives in a BuildKit cache mount, so a lockfile change only downloads the
# new packages. `copyfile` writes real files into node_modules (bun's default hardlinks can't
# cross into the mount), so the image holds the same files as before and not the cache itself.
RUN --mount=type=cache,id=commerce-bun-install-cache,sharing=locked,target=/root/.bun/install/cache   bun install --frozen-lockfile --backend=copyfile --cache-dir=/root/.bun/install/cache

# --- Build with the full pruned source ------------------------------------------------------
FROM installer AS builder
# `next build` runs on Node, not Bun: Bun 1.3.11 segfaults mid-build on linux/arm64 (Graviton)
# under memory pressure. `bun run` honours the `#!/usr/bin/env node` shebang once Node exists.
# Build stage only; the runtime image is unchanged.
# Node comes from the official image, not Alpine's package: Alpine's nodejs lags security
# releases (it still served 22.23.2 after the CVE-2026-111497 fix in 22.23.4). The official
# binary carries full ICU, so en-IN / hi-IN format the same as in the browser (React #418).
COPY --from=node:22.23.4-alpine /usr/local/bin/node /usr/local/bin/node
RUN apk add --no-cache libstdc++ libgcc
COPY --from=pruner /repo/out/full/ .
# turbo prune only copies workspace packages, not root-only files — packages/core and this
# app's customize-config.tsx both import these by relative path (see
# apps/docs/content/developer-docs/building/plugins.mdx).
COPY --from=pruner /repo/commerce.config.ts /repo/commerce.blocks.config.ts ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Lean build (packages/config/src/lean-build.ts): types are checked before every PR with
# TypeScript 7 (`bun run typecheck`), so the build skips Next's slower TypeScript 5.9 pass, and
# two page workers instead of one per core. Measured: fits a 4 GB machine with 4 GB of swap.
ENV BUILD_TYPECHECK=0
ENV BUILD_CPUS=2
# Caps Node's own heap (Turbopack's native memory is outside it). The lean build peaked at about
# 6 GB in total on 8 Nov 2026, against 8.7 GB before.
ENV NODE_OPTIONS=--max-old-space-size=4096
# Next inlines NEXT_PUBLIC_* into the browser bundle at build time, so the worker URL shown on
# the Settings pages has to be known here (release.yml passes the repo variable of this name).
# Left unset when empty so the code's own localhost fallback applies.
ARG NEXT_PUBLIC_WORKER_URL
# `.next/cache` (Turbopack's build cache) lives in a BuildKit cache mount, so a rebuild on the
# same machine starts warm and recompiles only what changed. The mount never enters the image;
# `.next/standalone` and `.next/static` are written beside it and copied below as before. One
# cache per platform (an amd64 and an arm64 build don't share compiled output), and `locked` so
# two builds at once wait rather than write the same cache. On a fresh CI runner it starts empty.
# `bun run build` runs `next build` in two processes (apps/admin/package.json): `compile`, then
# `generate`. Turbopack keeps its compile memory until its process exits, so in a single process
# the page workers start on top of it; split, they start in a fresh one. Same output, about 9%
# lower peak (measured 8 Nov 2026).
ARG TARGETPLATFORM
RUN --mount=type=cache,id=commerce-admin-next-cache-$TARGETPLATFORM,sharing=locked,target=/repo/apps/admin/.next/cache \
  if [ -z "$NEXT_PUBLIC_WORKER_URL" ]; then unset NEXT_PUBLIC_WORKER_URL; fi \
  && bun run build --filter=@commerce/admin
# Drop from the traced server what can never load: glibc builds of sharp (the image is musl,
# the linuxmusl build beside them is used) and TypeScript (traced from Next's config loader;
# the standalone server reads the saved config, never next.config.ts).
RUN cd /repo/apps/admin/.next/standalone/node_modules/.bun \
  && rm -rf typescript@* @img+sharp-libvips-linux-x64@* @img+sharp-linux-x64@* \
  && find /repo/apps/admin/.next/standalone -type l ! -exec test -e {} \; -delete

# --- Minimal runtime image ------------------------------------------------------------------
# Plain Alpine (the release the bun image is built on): the server runs on Node, so the bun
# binary that `base` carries (~90 MB) has no job here.
FROM alpine:3.22 AS runner
# Alpine fixes published after the base image (musl, zlib).
# APK_REFRESH: the CI passes a value that changes on every run (github.run_id) so BuildKit's
# layer cache (type=gha) cannot reuse an old upgrade layer and skip new Alpine fixes.
ARG APK_REFRESH=
RUN echo "apk refresh: $APK_REFRESH" >/dev/null && apk upgrade --no-cache
# The standalone Next server runs on Node: Bun 1.3.11 fails to load Next's compiled
# server runtime ("Expected CommonJS module to have a function wrapper").
# Node comes from the official image, not Alpine's package: Alpine's nodejs lags security
# releases (it still served 22.23.2 after the CVE-2026-111497 fix in 22.23.4). The official
# binary carries full ICU, so en-IN / hi-IN format the same as in the browser (React #418).
COPY --from=node:22.23.4-alpine /usr/local/bin/node /usr/local/bin/node
RUN apk add --no-cache libstdc++ libgcc
WORKDIR /app
RUN addgroup -S nodejs && adduser -S nextjs -G nodejs
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3200
ENV HOSTNAME=0.0.0.0

COPY --from=builder /repo/apps/admin/public ./apps/admin/public
COPY --from=builder --chown=nextjs:nodejs /repo/apps/admin/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/admin/.next/static ./apps/admin/.next/static

USER nextjs
EXPOSE 3200

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3200/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/admin/server.js"]

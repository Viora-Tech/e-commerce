# syntax=docker/dockerfile:1.7
#
# Image for the admin SPA (React + Vite, pages from src/shared): builds dist/ and serves it
# with scripts/serve.ts (static files, index.html for every app address, /api/* to api-rs,
# Rust hand-backs replayed on today's Next admin).
#
# Build with the REPO ROOT as the context:
#   docker build -f apps/admin-spa/Dockerfile -t koomerce/admin-spa .
#
# Runtime env: ADMIN_API_URL (api-rs, e.g. http://api-rs:4640), ADMIN_FALLBACK_URL (today's
# Next admin, e.g. http://admin:3000), PORT (3300).

FROM oven/bun:1.3.11-alpine AS base
WORKDIR /repo
RUN apk add --no-cache git ca-certificates

FROM base AS pruner
RUN bun add -g turbo@2.11.2
COPY . .
# The shared screens are in src/shared; admin comes along for its public/ folder (vite.config.ts).
RUN turbo prune @commerce/admin-spa @commerce/admin --docker

FROM base AS installer
COPY --from=pruner /repo/out/json/ .
COPY --from=pruner /repo/out/bun.lock ./bun.lock
COPY patches ./patches
RUN --mount=type=cache,id=commerce-bun-install-cache,sharing=locked,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --backend=copyfile --cache-dir=/root/.bun/install/cache

FROM installer AS builder
COPY --from=pruner /repo/out/full/ .
COPY --from=pruner /repo/commerce.config.ts /repo/commerce.blocks.config.ts ./
ENV NODE_ENV=production
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN cd apps/admin-spa && bun x vite build

# serve.ts loads admin code for /api/own-editor/fields, so the workspace stays in the image.
FROM builder AS runner
ENV PORT=3300
EXPOSE 3300
WORKDIR /repo/apps/admin-spa
CMD ["bun", "--no-env-file", "scripts/serve.ts"]

# Rust admin images in the deploy action (27 Dec 2026)

- New `apps/api-rs/Dockerfile`: the Rust admin API (distroless, port 4640, context `apps/api-rs`).
- New `apps/admin-spa/Dockerfile`: builds the React admin (Vite) and serves it with
  `scripts/serve.ts` (port 3300). Env: `ADMIN_API_URL` (api-rs), `ADMIN_FALLBACK_URL` (the Next
  admin, for Rust hand-backs).
- `platform-koomerce.yml`: jobs `build-api-rs` and `build-admin-spa` push
  `ghcr.io/viora-tech/e-commerce-api-rs:<sha>` and `e-commerce-admin-spa:<sha>`. They are NOT in
  the deploy hook's service list yet: the server template must get the two services first
  (owner), then add them to `deploy.needs` and `BUILT`.
- api-rs app list regenerated (`tools/shell_apps.ts`, `tools/app_connect_forms.ts`) so the Year
  recap app shows.
- The deploy setup before this change is tagged `deploy-next-2026-12-27`.

Server env for api-rs: DATABASE_URL, AUTH_SECRET (same as the admin's auth secret), REDIS_URL,
optional DATABASE_URL_OWNER, POOL. Plan: new admin on its own subdomain next to the old one first.
Not built in Docker locally yet: the first GitHub run is the first real build.

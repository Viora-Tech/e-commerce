# api-rs: custom domains and the affiliate portal address (26 Dec, unswept)

Branch `rust-move` only. New module `apps/api-rs/src/procs/domains_rs.rs`, routed in `kit_routes.rs`.
Not in `tools/ported.ts` yet: it joins after the combined sweep.

## Ported

- `domains.connect`, `domains.retryCertificate`, `domains.setPrimary`, `domains.setRedirect`,
  `domains.remove`: whole (no outside call; the retry and a routed remove write their outbox rows
  like TS).
- `domains.verify`: `DOMAIN_PROVIDER=dev` whole. `cloudflare`: subdomains whole (custom hostnames
  API through `CLOUDFLARE_API_BASE_URL`, DNS through `DOMAIN_DNS_SERVER`); an apex hands back (TLS
  handshake), and without `DOMAIN_DNS_SERVER` every cloudflare verify hands back. `dns`: hands back.
- `affiliates.portalDomain.get/connect/verify/remove`: whole, through the same helpers. The extra
  grant (`settings.read` / `settings.manage`) hands back when missing or held for approval.
- Step-up: the central `step_up::refuse` already covers every one of these paths.

## TS changes (env overrides, real defaults kept)

- `packages/core/src/domains/cloudflare.ts`: `CLOUDFLARE_API_BASE_URL` overrides the API base.
- `packages/core/src/domains/dns-provider.ts`: `systemResolver()` asks `DOMAIN_DNS_SERVER` when set;
  used by the dns and cloudflare providers (`cloudflare-provider.ts` imports it).

## Fakes and sweep

- `tools/fake_cloudflare.ts` (under `/cf` of fake_outside.ts, state per side), `tools/fake_dns.ts`
  (UDP, `*.test` names only).
- `parity_writes.ts`: sections `outside-domains` (dev provider) and `outside-domains-cf` (run ALONE:
  sets DOMAIN_PROVIDER=cloudflare and the fake keys before api-rs starts). `CLOUDFLARE_API_BASE_URL`
  always points at the fake when the fakes run. Random verification tokens are masked.
- Bun's `resolveTxt` returns each chunk of a TXT record as its own record (Node joins them per
  record); the fake only serves one-chunk records, and Rust keeps Node's per-record join.

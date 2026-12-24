# Snapmint visibility check sends our server IP

- **What changed:** Snapmint's Visibility V2 call (`POST /ext/v1/visibility`) now sends our server's own public IPv4 address in `x-forwarded-for`, not the shopper's. Snapmint asked for this on 24 Dec 2026: the IP must be the one they allow-listed.
- **How the IP is found:** `SNAPMINT_SERVER_IP` on the server if set (recommended: the live server's IPv4). Otherwise the server asks `https://api.ipify.org` once over IPv4 and keeps the answer; a failed lookup is retried after 5 minutes, and the call goes without the header meanwhile.
- **Files:** `packages/payments-snapmint/src/server-ip.ts` (new), `snapmint.ts`, `visibility.ts`, tests.
- **After release:** set `SNAPMINT_SERVER_IP` on the storefront and admin services (optional), then check that the visibility check stops failing with 403 in the logs.

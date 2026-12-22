# Snapmint eligibility check over IPv4

After Snapmint allow-listed our server (200.141.10.214), Visibility V2 still answered 403 (live log
22 Dec 2026 12:20 IST, no JSON body). The host `apis.snapmint.com` is behind Cloudflare
(`server: cloudflare`, empty 403 to any address not on the list; a faked `x-forwarded-for` does
not get through) and has IPv6 addresses as well as IPv4. A server with IPv6 may connect over it,
which is not on Snapmint's list.

- `packages/payments-snapmint/src/ipv4-fetch.ts`: a fetch that connects with `family: 4`.
- `SnapmintProvider` uses it for the `ext` host (Visibility V2) only; carts and the API host are
  unchanged, and a test's injected fetch is kept.
- Checked from a laptop: the IPv4 call reaches Cloudflare and gets the same 403 (laptop not on the
  list). After release, the live log should show no "Snapmint request failed (403)" for a checkout.
  If it still does, the server's IPv4 egress address is not the one Snapmint listed: ask the host.

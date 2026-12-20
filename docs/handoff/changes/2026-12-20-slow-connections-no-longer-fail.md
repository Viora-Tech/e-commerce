# Calls to Google and others no longer fail on a slow connection

- Live, "Refresh now" in Google Search Console said "Could not reach Google". The logs show the same
  pattern on other calls: `AggregateError [ETIMEDOUT]` for each IPv4 address, then `ENETUNREACH`
  for IPv6.
- Cause: Node waits 250 ms per address, then moves on. The server has no IPv6, so when the first
  connection takes longer than that, every address is used up and the call fails at once.
- Fix (`apps/admin/src/instrumentation.ts`, `apps/storefront/src/instrumentation.ts`): 2 seconds
  per address. The worker runs on Bun and is not changed.
- EMI & offers, Gateways: the help text said Snapmint takes orders from Rs 1,500; it is Rs 199 to
  Rs 1,00,000.

# Settings › Domains › domain page copies Shopify's

- Header: title + status pill (no dot), subtitle "Managed by Koomerce" on platform domains and
  "Added on <date>" on custom ones (we do not know a custom domain's registrar, so no provider).
- Status card (`domain-checks-card.tsx`): a banner on top, `domain-status-banner.tsx`, an inline
  SVG globe with a badge in our status tokens (green tick connected, amber clock waiting, red "!"
  failed), then the DNS / live / SSL checks as before. No region grid: our backend does not check
  regions. Shopify shows no status card on its healthy platform domain, so ours hides it there too.
- "Domain target and type" is a section heading outside the card with an info tooltip; Type keeps
  Change (opens the existing type dialog: primary / redirect / alias). Primary's note line dropped.
- The "Domain settings" menu shows only on custom domains (Shopify has none on its own domain);
  it holds Remove domain. Copy: `domainStatusCardContent` (+ Hindi).
- Not verified against Shopify: its custom-domain screen (banner, checks, menu items). The
  reference Shopify stores are dev stores with only the .myshopify.com domain.

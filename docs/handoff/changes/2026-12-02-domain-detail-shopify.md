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

## Side-by-side pass (owner: "still does not look same")

Measured Shopify's list and domain page in the browser and matched:
- Status badges: Shopify's filled 1.25rem pill (no border, no dot, 0.5rem radius) via
  `DomainStatusBadge variant="pill"` (fill = the tone's `*-border` token), list and page header.
- Primary badge: 1.625rem tall, 0.5rem radius, 0.5rem sides, body size, normal weight.
- Row icon: a 1.5rem rounded tile holding the 1rem globe (link glyph for redirecting domains);
  tree lines re-centred on the tile and drawn in `muted-foreground/40` so they show.
- Hover actions: 1.75rem round icon buttons, side by side, as Shopify's eye + pencil.
- Card inset 0.375rem / 0.25rem around the grey header row, like Shopify's 4–8px.
- Target / Type rows: label in normal weight, value in caption size, 1.25rem icons in ink.
- Banner copy: "Securing your domain" once DNS is in place and only SSL is pending.
- Fixed a Base UI console error: check rows froze their first open state.

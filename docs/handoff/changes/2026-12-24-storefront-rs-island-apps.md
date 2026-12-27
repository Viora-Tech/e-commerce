# Rust storefront: island apps and whole-document parity (off)

On dev only; Rust still serves no pages to shoppers.

- **Island apps ported** (`apps/storefront-rs/src/pages/render/islands.rs`): the Inbox chat
  button and its module config, Chatwoot, the Pixels app, Umami, and the market pop-up, written
  exactly as Next's plain route writes them (`plain-html/render.ts`, `islands.ts`,
  `chat-launcher.ts`). The fixed strings and module addresses come from
  `generated/island-apps.json` (`tools/page_parity/gen_static.ts`; run it again when those TS
  files change). The Rust skips `market-banner` and `island-app` are gone, as in Next.
- **Two cases Rust still hands back** (Next draws them plain): `chatwoot-identity` (Chatwoot set
  to identify a signed-in shopper needs the HMAC secret decrypted) and `experiments` (GrowthBook
  set up, test marker cookie, a yes to analytics).
- **Whole-document parity** (`tools/page_parity/whole.py`): puts the local DB into plain-able
  states (imported theme live, quantity-breaks embed off, Storefront speed on, per-case apps,
  pixels, markets and page templates), compares Rust and Next head to `</html>`, and restores
  every row it touched. Result: 33/33 whole documents equal (15 page templates, tracking ids,
  Inbox, Chatwoot, Pixels, Umami, consent cookie, market pop-up); section parity still 350/351.
- **App embeds** (`apps/storefront-rs/docs/app-embeds.md`): Quantity breaks and EMI offers draw
  nothing on home and content pages, so the `app-embed` skip could ignore them; Loyalty and the
  Reviews tab need islands. Recommendation only, Next unchanged.
- New Rust dependency: `url` (WHATWG URL parsing, as `new URL` in the TS normalisers).

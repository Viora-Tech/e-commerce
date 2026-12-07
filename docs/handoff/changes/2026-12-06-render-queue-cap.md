# Render queue cap: visitors and prefetches no longer queue without limit

Committed straight to `dev` (6 Dec). No migration. New env `STOREFRONT_RENDER_QUEUE_MAX`.

**Incident (6 Dec 07:28 UTC, live):** the storefront died with "JavaScript heap out of memory".
The render queue (`lib/render-gate.ts`, 4 slots) had grown to 170 waiters (0–1 crawlers), the
oldest 63 s. Just before, ordinary browser user agents asked for every footer/menu page of
Waimers (`/`, `/pages/faq`, `/pages/about`, ... 13 paths) within ~2 s. The gate only sent
crawlers a 503; people queued without limit.

**Now** (`lib/render-admission.ts`, called from `proxy.ts` before the ticket is issued):

- Nobody waiting: everyone gets in, as before.
- A prefetch or prerender (`Next-Router-Prefetch`, `Next-Router-Segment-Prefetch`,
  `Sec-Purpose`/`Purpose` with prefetch or prerender, `X-Moz: prefetch`) is shed as soon as one
  request waits.
- Crawlers: shed once anyone has waited 5 s (unchanged), 503 text with `Retry-After: 30`.
- Visitors: shed once 24 wait (`STOREFRONT_RENDER_QUEUE_MAX`) or the oldest has waited 15 s.
- Shoppers (cart or sign-in cookie): shed only at 4 × the cap (96). The gate itself refuses to
  queue past that hard cap for anyone (`RenderGate.maxQueued`), so the line is bounded.
- A shed visitor or shopper on a plain HTML page (`/`, `/pages/*` with Storefront speed on, as
  Waimers is) still gets the page if the render cache holds every part: the ticket is marked
  `noWait`, cached sections cost no slot, and the first part that would need a render throws
  `RenderBusyError`, which the plain route (`app/-h/.../route.ts`) answers with the busy page.
  Any other page (React) gets the busy page from the proxy straight away. Hono product pages go
  through (other service).
- Busy page: `503`, `Retry-After: 5`, `cache-control: no-store`, `x-storefront-render: busy`,
  under 1 KB, no assets, `<meta http-equiv="refresh" content="5">`. Copy in `data/errors.ts`
  (`busyPageContent`).
- Every shed is counted (`shed` in the queue stats and the 10-minute memory report) and logged as
  `storefront render queue full: page request shed`, at most once per 10 s, with the path, user
  agent, referer and `Sec-Fetch-*` / `Sec-Purpose` headers, so the next burst shows its source.
- `RenderBusy` errors are not reported to Sentry (`instrumentation.ts`), like `RenderAborted`.

**Burst source (not proven):** the live home page (`x-storefront-render: plain`) links exactly
those pages, but nothing on it prefetches them: no speculation rules, no `<link rel=prefetch>`, no
`Speculation-Rules` header from Cloudflare, none of the theme's 33 scripts fetches page links, and
our own island/shim scripts and cache warmer (sequential, bot user agent) do not either. Likely a
link-checking or AI/SEO tool with a browser user agent. The shed log line now records what sent it.

**Files:** `apps/storefront/src/lib/render-admission.ts` (+ test), `lib/render-gate.ts`
(`RenderBusyError`, `isRenderBusy`, `queueLimits`, `noWait`, `maxQueued`, `shed`),
`lib/render-slot.ts`, `proxy.ts`, `app/-h/[storeId]/[[...path]]/route.ts`, `instrumentation.ts`,
`data/errors.ts`, `packages/config/src/env.ts`, `.env.example`, `deploy/*`, developer docs
performance page.

**Tests:** `bunx vitest run src/lib/render-admission.test.ts src/lib/render-gate.test.ts` (53
pass); storefront `tsc --noEmit` clean.

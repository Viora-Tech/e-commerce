# Architecture guardrails

`bun run test:sweeps` runs a set of vitest "sweeps" over the whole repo — static checks
that are cheaper than a code review and catch drift a human won't notice across 1,400+
files. They run in CI (`.github/workflows/ci.yml`) in the `lint` job, right after `bun run lint`,
alongside the `typecheck` and `test` jobs.

Shared walking/parsing code lives in `scripts/sweeps/walk.ts` (lists `.ts`/`.tsx` files
under given repo-relative roots, parses imports/exports with the TypeScript compiler
API — the same approach `scripts/check-components.ts` already uses). The finders behind the
consistency sweeps (m–t below) live in `scripts/sweeps/consistency.ts`, so one can be run on
its own when rebuilding an allow-list.

## The ratchet pattern

Every sweep here is a **ratchet**, not a big-bang fix: each one has a typed `ALLOWLIST`
constant next to it, listing every violation that existed on the day the sweep was
added, each with a one-line reason. The sweep passes today because every current
violation is on the list. It fails the moment someone adds a **new** one that isn't.

- **Fixing** a violation (moving a query behind a service, deleting a `dangerouslySetInnerHTML`,
  wiring up an "orphan" export) means removing its allow-list entry — the list should only
  shrink over time.
- **Allow-listing** a new, deliberate exception means adding an entry with a real reason —
  not just to make the sweep pass. If you can't explain why in one line, fix it instead.
- Every ratchet sweep also asserts its allow-list has **no stale entries** — if you fix a
  violation but forget to delete its allow-list row, that test fails too, so the list stays
  honest.

`dead-code` is the one exception: it's not a ratchet, it's a fixed "these must never come
back" list (see below).

## The sweeps

### a. `service-layer` (`scripts/sweeps/service-layer.test.ts`)

Direct `@commerce/db` / `drizzle-orm` value-imports are only allowed in the service layer:
`packages/core`, `packages/db`, `packages/api/src/services`, and `scripts/`. Everywhere
else (app routes, the worker, plugin packages) should go through a core service function
instead of touching the db client directly.

**Fix a violation**: move the query into a `packages/core` (or `packages/api/src/services`)
function and call that instead. **Allow-list**: one entry per file (`exact: true`) with a
reason. Since 2026-10-01 there are no folder entries for `apps/` or the plugins, so a new
file in the storefront, the worker or a plugin that reads the db directly fails even though
its neighbours are listed.

### b. `client-imports-server` (`scripts/sweeps/client-imports-server.test.ts`)

A `'use client'` module must not VALUE-import anything from a server-only package —
`@commerce/core`, `@commerce/db`, `@commerce/auth`, `@commerce/storage`(`-r2`),
`@commerce/payments`(`-razorpay`), `@commerce/shipping`(`-delhivery`/`-shiprocket`),
`@commerce/api`, `@commerce/ai` (its root reads the platform AI keys; use `@commerce/ai/client`). `import type` is always fine. `@commerce/core`/`@commerce/db` are already
enforced as part of `bun run lint` by `scripts/check-components.ts` — this sweep re-asserts
that and extends it to the rest of the server-only surface (see "server-only" below).

**Fix**: import types only, or move the value you need behind a pure client-safe subpath
(e.g. `@commerce/core/catalog`) the way `docs/conventions.md` describes.

### c. `no-orphans` (`scripts/sweeps/no-orphans.test.ts`)

An exported function/const/class in `packages/*/src` with no importer anywhere else in
the repo is an orphan. Types are exempt. Test-only use doesn't count. A package's public
entry (its `package.json` `exports` targets) counts as consumed as soon as *anything*
imports that package at all — its named exports are its public API surface, not
individually tracked.

**Fix**: wire the export up, or delete it. **Allow-list**: add `{ file, names, reason }` —
usually `'no external importer today — investigate before removing'` is enough; a more
specific reason is better if you know one (e.g. "kept for an upcoming PR"). A listed name
that gains an importer (or whose file becomes a consumed package entry) is stale and fails
the second test, so remove it.

### d. `dead-code` (`scripts/sweeps/dead-code.test.ts`)

Not a ratchet — a fixed list of paths and dependencies that were deliberately removed and
must never come back (`REMOVED_PATHS`, `REMOVED_DEPENDENCIES`). Currently: the India order
map component/data (`india-order-map.tsx`, `data/india-map.ts`), `@svg-maps/india`, and
`@measured/puck`. Add to this list whenever you delete something that a merge, revert, or
copy-paste could plausibly reintroduce.

### e. `dangerous-html` (`scripts/sweeps/dangerous-html.test.ts`)

Every `dangerouslySetInnerHTML` usage must be on the allow-list, with a reason. It's a real
XSS surface — a reason should say why the HTML is safe (fully static/self-built, like a
`<style>` tag or JSON-LD, or already sanitised, like rich text through `packages/richtext`),
never "it's fine".

**Fix**: don't use `dangerouslySetInnerHTML` for anything that could contain user input
without going through `packages/richtext` (or equivalent) sanitisation first.

### f. `money-format` (`scripts/sweeps/money-format.test.ts`)

Every `Intl.NumberFormat(...)` call site outside `@commerce/money` (`packages/money`) is on
the allow-list. That module is the one currency-aware home (INR/EUR/USD): `formatMoney`,
`formatNumber`, `formatSignedMoney` ("+₹49" / "−₹99.98"), `formatPercent` and `parseRupees`
(typed rupees → paise). The admin reaches it through `useFormat()` (`lib/format.ts`) and
`lib/money.ts`; the storefront and blocks through `formatPaise` in `packages/blocks/src/money.ts`.
Today the only allow-listed site is the animated counter's digit regrouping (`count-up.tsx`).
Hand-built `₹${...}` strings are caught by review and the duplicate-helpers sweep (`inr`,
`formatSigned`, `toPaise` must not come back), not by this one.

### g. `hardcoded-colours` (`scripts/sweeps/hardcoded-colours.test.ts`)

Hex colour literals (`#fff`, `#a1b2c3`) in `.tsx` UI files under the app/component/block/
editor roots (not the vendored `packages/ui/src/components/shadcn/**`), outside the
allow-list. Per `docs/conventions.md`, UI code should read CSS variables from
`globals.css`, never hardcode a colour. Scope excludes token/palette *definitions*
(`packages/core/src/theme/**`, email themes, invoice PDF templates) — those are where hex
colours legitimately live; this sweep is about UI code that should be reading a token
instead (e.g. `product-categories-card.tsx`, `gst-invoices/look-group.tsx`).

**Fix**: replace the hex literal with a CSS variable / token. **Allow-list**: only for UI
that inherently renders a user- or merchant-chosen raw colour (a swatch picker, an email
preview of someone else's inline styles).

The same scope is also checked for **Tailwind palette classes** (`bg-red-500`,
`text-neutral-700`, `ring-gray-200/50`): they are raw colours that only look like utilities.
Use the tokens (`bg-primary`, `text-muted-foreground`, `border-border`, `text-destructive`).
Own allow-list: `PALETTE_ALLOWLIST` (today the printed packing slip and the theme editor's
preview overlay).

### h. `source-of-truth-header` (`scripts/sweeps/source-of-truth-header.test.ts`)

New files under `packages/core/src` and `packages/plugins/src` must start with:

```ts
/** SOURCE OF TRUTH: <keywords> — WHAT / WHY */
```

so it's obvious at a glance which module owns a piece of business logic. Enforcement is a
frozen snapshot (`EXISTING_FILES`) of every file that existed in those two packages when
this sweep was added — anything **not** in the snapshot is "new" and needs the header.
This avoids a `git diff`-against-main dependency (works in a shallow clone, or a plain
`bun run test:sweeps` with no git history), at the cost of never retroactively checking
existing files. That's an accepted trade-off, not a bug.

### i. `secret-fields` (`scripts/sweeps/secret-fields.test.ts`)

Not a ratchet — every provider config field across `payments-*`, `shipping-*`,
`notifications-*` and `storage-*` connectors is already flagged correctly, so any
violation here is new and should be fixed, not allow-listed. A `ProviderField` whose
`key` matches `/secret|token|password/i` (case-insensitive, whole word — see the sweep's
own comment for why substrings like "key" or "pin" are deliberately excluded) must
declare `secret: true`. A second check round-trips every real connector factory through
`encryptProviderSettings` and confirms flagged fields come back encrypted and decrypt to
the original value. See `docs/security/data-protection.md` for what this feeds into
(encryption, masking, rotation) and why the field flag is the source of truth, not just
the name regex.

## Cross-store leak test (DB-backed, in `bun run test`)

`packages/api/test/cross-store-leak.test.ts`. Not a static sweep: it runs against Postgres
with the api suite, but it is a guardrail in the same spirit, and it covers new code without
anyone editing it.

1. **Two stores, every table.** `seedEveryTable` (`packages/db/test/seed-every-table.ts`,
   exported as `@commerce/db/test/seed`) reads the catalogue and puts rows in every table
   that has a `store_id`, for store A and store B, parents before children, values shaped to
   pass each column's type and `in (...)` checks. A table added next month is seeded
   automatically; the test fails if the seeder cannot fill one.
2. **Walk the whole router.** Signed in as store A's owner, it calls every procedure in
   `appRouter` twice, with an input built from the procedure's own Zod schema
   (`test/support/sample-input.ts`): once with store A's ids, once with store B's ids as a
   probe. It then calls every exported loader in `apps/storefront/src/lib` whose first
   argument is `tx`, inside store A's `withStore`, with A's and B's handles.
3. **It fails when** a response (or an error message) holds any id or seeded value of store
   B other than an id the call itself passed in; when any of store B's rows changed; or when
   any of store A's rows now holds one of store B's ids (A linked B's data into its own, which
   RLS does not stop because foreign-key checks bypass it).

**Fix a finding** in the service: read the referenced row under RLS before writing a
reference to it (see `addOrderNote` and `assertOwnSegment` in campaigns, the two this test
found when it was added). **SKIP** (top of the file) is only for procedures that reach an
outside service (gateway, courier, mailer, Shopify, DNS) or that would end the walk (switch
or delete the store under test), each with its reason. The test also asserts a coverage
floor (62% of callable procedures answer at least one call without an error) so a broken
input generator cannot pass silently, and it checks its own detector on a planted leak. AI
runs on the mock model (`AI_PROVIDER=mock`) during the walk, so AI procedures are walked too;
a new namespace whose `id` is not a product gets a `NAMESPACE_TABLE` entry.

### j. `pinned-actions` (`scripts/sweeps/pinned-actions.test.ts`)

Not a ratchet. Every `uses:` in `.github/workflows/*.yml` must be `owner/repo@<40-hex SHA> # vX.Y.Z`
(security audit D-02): a tag can be moved by whoever controls the action's repository, and the
release job holds a GHCR write token. **Fix**: look up the release's commit
(`gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`) and pin it with the tag as a comment.

### k. `deploy-compose` (`scripts/sweeps/deploy-compose.test.ts`)

Not a ratchet. Every key in `packages/config/src/env.ts` reaches the apps through `x-app-env`
in `deploy/docker-compose.prod.yml` and is documented in `deploy/env.production.example`, except
a short `NOT_FOR_APPS` list with reasons (dev-only and backup-only keys). Postgres, Dragonfly
and migrate stay on the `internal` network only; worker and backup also join `egress`
(security audit D-12).

### l. `storefront-action-store` (`scripts/sweeps/storefront-action-store.test.ts`)

Not a ratchet. No exported function of a `'use server'` file under `apps/storefront/src` may take
the store id as its first parameter (`storeId`, `store`, `bound`): every server action is an
endpoint the browser can call with any arguments, so the store comes from the hostname
(`requestStoreId()` / `x-store-id`, set by `proxy.ts`). Security audit D-13.

### m. `near-duplicate-files` (`scripts/sweeps/near-duplicate-files.test.ts`)

Two source files over 40 normalised lines (trimmed, no blanks, imports or comments) that
share 85% or more of their lines are a copy that will drift. **Fix**: one owner with options
(find, extend, then create), as the courier connect/overview pages now share
`components/apps/shared`. **Allow-list**: `{ pair: 'a <-> b', reason }`.

### n. `duplicate-helpers` (`scripts/sweeps/duplicate-helpers.test.ts`)

`HELPER_OWNERS` in `consistency.ts` names each single-home helper and its owner file:
`settingsSecret` (@commerce/config), `safeEqual` (@commerce/payments), `isUniqueViolation`
(@commerce/db), `parseRupees`/`formatSignedMoney`/`formatPercent` (@commerce/money),
`IST_OFFSET_MS`/`msUntil`/`formatCountdown` (@commerce/dates), `slugify`/`msUntilLaunch` (core), `initials` (admin lib),
`sentryOptions` (@commerce/observability), `redisRateLimiter` (@commerce/queue), ... A
function or const with one of those names declared anywhere else fails; names with no owner
(`toPaise`, `inr`, `todayIst`, `formatSigned`) were folded into an owner and must not come
back. Two more tests forbid `loadEnv(process.env).SETTINGS_SECRET` outside @commerce/config
and the IST offset spelled out (`330 * 60 * 1000`, `5.5 * 3_600_000`) outside @commerce/dates.
**Fix**: import the owner. **Add a helper**: give it an owner note and a `HELPER_OWNERS` row.

### o. `date-format` (`scripts/sweeps/date-format.test.ts`)

`Intl.DateTimeFormat`, `toLocaleDateString`, `toLocaleTimeString` and
`toLocaleString(locale, options)` outside `@commerce/dates`. Without a pinned zone the
server (UTC) and the browser (IST) disagree on the day and the text — a hydration error.
**Fix**: `formatInZone` (store timezone) from `@commerce/dates`; in admin components
`useFormat()` (`date`, `dateTime`, `when`, `pattern`) or `lib/format-date.ts`
(`formatPattern`, `formatNumericDate`, `todayKey`). Day maths (`dayKey`, `startOfDay`,
`startOfMonth`, `wallClock`) lives there too. **Allow-list**: per file with a reason.
The same sweep checks that every Dockerfile installing Alpine's `nodejs` also installs
`icu-data-full`: without it the server formats `en-IN` as `en-US` and drops `hi-IN`, so
server and browser text differ (React #418 on `/discounts`, issue #292).

### p. `server-only-guard` (`scripts/sweeps/server-only-guard.test.ts`)

See `server-only` below: app `lib/` modules that value-import a server package or
`@commerce/config` must start with `import 'server-only'`. Not allow-listed today.

### q. `status-literals` (`scripts/sweeps/status-literals.test.ts`)

UI code (admin, storefront, blocks) must not restate one of core's status lists
(order lifecycle/payment/fulfilment, `ORDER_MARKS`, `OPEN_ATTEMPT_STATUSES`,
`PURCHASE_ORDER_STATUSES`, `TRANSFER_STATUSES`) as a literal array, and must not import a
`...Status` type from `@commerce/db`. **Fix**: import from `@commerce/core/order-status`,
`@commerce/core/inventory`, `@commerce/core/marketing`. Not allow-listed today.

### r. `domain-errors` (`scripts/sweeps/domain-errors.test.ts`)

A new `class X extends Error` in core, the API or a plugin must extend `CommerceError`
(`packages/core/src/errors.ts`: a stable `code` the admin narrows on). Routers may not add a
bare `throw new Error(...)`: the per-file count in `ROUTER_THROWS` may only go down.

### s. `router-magic-limits` (`scripts/sweeps/router-magic-limits.test.ts`)

`.max(<number>)` on a `perPage`/`page`/`limit`/`search`/`query`/`q`/`ids`-style router input.
**Fix**: `PAGE_SIZE_MAX`, `PAGE_MAX`, `SEARCH_MAX`, `BULK_MAX` from `../procedures`
(`packages/api/src/procedures/limits.ts`). **Allow-list**: a deliberately different
ceiling (a 12-row picker, a 100-order courier batch), with why.

### t. `file-size` (`scripts/sweeps/file-size.test.ts`)

A `.ts` module (not tests or migrations) over 500 lines. Listed files may grow by at most 50
lines past their recorded size; one that drops under 500 must leave the list.

### u. `turbo-cache-graph` (`scripts/sweeps/turbo-cache-graph.test.ts`)

Not a ratchet. `test` and `typecheck` are cached by turbo (see "Testing fast" below), so a
task's hash must cover every file it depends on. `packages/core` imports the root
`commerce.config.ts` (the admin, `commerce.blocks.config.ts`), which pulls in every plugin
package — packages core does not list in its package.json, so turbo cannot see them. The root
`//#plugin-graph` task in `turbo.json` covers both config files and every package they import;
every package that depends on core adds it to its `test`/`typecheck` `dependsOn` in its own
`turbo.json` (copy `packages/core/turbo.json`). The sweep fails when a config imports a package
`//#plugin-graph` doesn't list (or lists one it no longer imports), or when a package that
depends on core has no such `turbo.json`. Without it, editing a plugin would replay a stale
cached pass for core, the API and the apps.

### v. `admin-routes` (`scripts/sweeps/admin-routes.test.ts`)

Admin URLs live once in `apps/admin/src/lib/routes.ts` (`routes.orders.detail(id)`). A string
literal admin path in an `href` or in `redirect` / `push` / `replace` under `apps/admin/src` is a
hardcoded one. Ratchet by **count per file**: a new one (or one more in a listed file) fails;
migrating one means lowering that file's number, and a stale (too high) number fails too.
`data/settings-search.ts` keeps hash and query links (`/settings/taxes?tab=...#x`) until `routes`
grows a query helper.

### w. `site-config` (`scripts/sweeps/site-config.test.ts`)

The brand name (`siteConfig.brand.name`, `packages/config/src/site.ts`) may not appear as a
literal string or JSX text anywhere else (tests and the docs app excepted). Not allow-listed.

### x. `theme-css-fence` (`scripts/sweeps/theme-css-fence.test.ts`)

Our theme's stylesheets (`packages/blocks/src/styles`) load on every storefront page, an imported
Shopify theme's too, and share class names with it. Every selector that reads one of our theme
settings (`:root[data-*]`, `:root:not([data-*])`) must end with `:not(:where(.shopify-section *))`
so it never reaches an imported section: ours sit at their defaults there and hid the imported
theme's quick-add buttons and sale badges (#1046). Not allow-listed.

### y. `handler-grants` (`scripts/sweeps/handler-grants.test.ts`)

A router handler never checks a change grant itself (`scope.can(permissions.ORDERS_CANCEL)`): a
role's *Needs approval* tick is only seen by `storeProcedureWith`, before the handler runs, so a
grant checked inside it skips the hold (#1409: the orders table's cancel ran at once, the order
page's waited). Name it on the procedure: `can(permission, (input) => [extra])` (`AlsoNeeds`,
`packages/api/src/procedures/also-needs.ts`). `*_READ` checks pass; a grant held in a variable is
listed with why it only shapes a read. Ratchet: new fails, stale fails.

### z. `store-apps-writes` (`scripts/sweeps/store-apps-writes.test.ts`)

`store.apps` is one JSON record many services share (installed apps, every app's settings, the
tax switches). A writer reads it, changes its part and saves the whole record, so a writer that
reads without the row lock loses whatever another writer saved meanwhile (installed apps vanished
on Waimers, #1523). A file that writes `apps` on the `store` table must call `lockStoreApps`
(`packages/core/src/apps/locked.ts`, SELECT … FOR UPDATE) before it reads what it writes back.
Ratchet with an empty allow-list: a new unlocked writer fails, stale entries fail.

### aa. `smooth-ui` (`scripts/sweeps/smooth-ui.test.ts`)

The "Smooth UI" rules (`docs/conventions.md`) over `apps/admin/src`, `packages/ui/src` and
`packages/editor/src` (`.ts`, `.tsx` and `.css`): no `transition-all` / `transition: all`; no
backdrop blur in a class string that also makes the element `fixed` or `sticky`; and every other
backdrop blur (class, inline `backdropFilter`, or a CSS `backdrop-filter` that is not `none` or a
`var(--glass-*-filter)` token) is allow-listed per file with a reason: small, static or
short-lived surfaces only (a drag-and-drop hint, the sign-in illustration). **Fix**: a solid
surface (`glass-bar`, `glass-popover`, `bg-raised`, `bg-popover`) and named transition
properties. Ratchet: new fails, stale fails.

### ab. `popup-shell` (`scripts/sweeps/popup-shell.test.ts`)

Every admin dialog draws with the one popup shell, `components/layout/dialog-content` with
`dialog-header` and `dialog-footer` (or FormDialog / ConfirmDialog, which sit on it): one set of
widths (`standard`, `wide`, `full`), `panel` for pickers with their own scrolling panes, the title
clear of the X, a sticky footer, and the `busy` / `dirty` close guards. Importing
`DialogContent`, `DialogHeader` or `DialogFooter` from `@commerce/ui/shadcn/dialog`, or any
`AlertDialog*` part, outside the shell fails. Allowed: the shell's own files and the command
palette. **Fix**: import the layout parts instead. Ratchet: new fails, stale fails.

### ac. `design-guard` (`scripts/sweeps/design-guard.test.ts`)

Keeps what the admin design audit removed (14 Nov 2026) from coming back, over `apps/admin/src`:

1. **Arbitrary type sizes** (`text-[0.8125rem]`, `text-[11px]`): use the named scale in
   `packages/ui/src/styles.css` (`text-body`, `text-caption`, `text-micro`, `text-period`,
   `text-card-title`, `text-section-title`, `text-stat`…). Allowed: the checkout preview
   miniature, SVG illustration text, the Home live-now figure, the score ring, the command
   palette input and the Preferences text-size preview.
2. **Raw `text-xs` / `text-sm` / `text-base`**: `text-period` (0.75rem/1rem) and `text-body`
   (0.875rem/1.25rem) are the same sizes under a name; 1rem text is `text-card-title`. The theme
   customizer chrome (`themes/customize/`, `lib/customize-*`) is skipped. Allowed: the phone-size
   input that stops iOS zoom, search-result previews, storefront look-alike previews, the gift card
   code, and order/product page files the wave 3 page passes own.
3. **Retired kit parts**: imports of `components/kit/` parts other than `kit-progress`
   and `kit-thumb` fail, and so does a new file in `components/kit/`. Use Button,
   Field, SearchField and SimpleTable.
4. **`rounded-2xl` / `rounded-3xl`**: cards are `rounded-lg`. Allowed: logo and icon tiles, chat
   bubbles and reply pills, the command palette, the live globe glass label, two banners.
5. **shadcn `Badge`** in the admin: use StatusChip (states, tags) or CountBadge (counts).

Raw `DialogContent` is the popup-shell sweep (ab). Ratchet: new fails, stale fails.

### ad. `storefront-margins` (`scripts/sweeps/storefront-margins.test.ts`)

Margin utilities (`mx-auto`, `my-16`, `mb-2`, `-mt-1`, `space-y-4`) in `apps/storefront/src` never
apply. Tailwind v4 puts utilities in `@layer utilities`, and an unlayered rule beats a layered one
whatever its specificity; every storefront page carries an unlayered `* { margin: 0 }` (our blocks'
`base.css`, and an imported Shopify theme's own copy). Lay storefront UI out with `gap`, padding and
`justify-center` (`components/system/system-panel.tsx` for a system page's card), or write the
margin important (`mx-auto!`). Ratchet per file with a count: new fails, a listed file gaining one
fails, stale fails.

### ae. `admin-native-select` (`scripts/sweeps/admin-native-select.test.ts`)

No browser dropdowns in the admin (owner, 1 Dec 2026). Importing
`@commerce/ui/shadcn/native-select` or writing a raw `<select>` in any `apps/admin/src/**/*.tsx`
fails. **Fix**: the shadcn popover `Select` from `@commerce/ui/shadcn/select` (id, aria-label, size
and className on `SelectTrigger`); an option whose value is `''` travels under a stand-in such as
`'__none__'`. No allow-list. The storefront still uses NativeSelect, so it stays in packages/ui.

### af. `ui-polish` (`scripts/sweeps/ui-polish.test.ts`)

Two of the "UI polish" rules (`docs/conventions.md`) over the source of every app and of
`packages/{ui,blocks,editor}`: no thin text (`font-thin`, `font-extralight`, `font-light`) and no
`h-screen`, `min-h-screen`, `max-h-screen` or `100vh` in a class. **Fix**: `font-normal` or
heavier; `svh` for a first screen, `dvh` for a drawer or panel. No allow-list.

### The `no-restyle` guard (`bun run lint:design`)

`.oxlintrc.json` runs `@shadcn/lint`'s `no-restyle` twice. `shadcn/no-restyle` warns for every
component, as before. `shadcn-guard/no-restyle` (the same plugin under a second name,
`scripts/lint/shadcn-guard.mjs`, because oxlint sets severity per plugin) is an **error** for the
shared parts the design audit settled: Button, DataCard, Card, Input, Textarea, NativeSelect,
SearchField, Label and the Field parts, Skeleton, the dialog parts, FormDialog, ConfirmDialog,
Table and its parts, SimpleTable, ResourceTable, Alert parts, Badge, StatusChip, EmptyState and the
Empty parts, PageHeader, PageBody, PageColumns, PillTabs, ToggleGroup, StatTile, RecordCombobox.
Its contracts say what callers may still set (layout everywhere; `gap-*` on cards and field sets;
the named type tokens where typography is open; `px-0` / `p-0` on inline link buttons). A wrapper
that forwards `className` to a guarded part is checked against that part. To add a part, add its
name to both the guard's catch-all pattern and the main rule's last contract, and its contract.

Files where the guard only **warns** (the override block next to the rule), with the reason (paths under `apps/admin/src/components/` unless they start with `app/`):

| File | Why |
| --- | --- |
| `layout/data-card.tsx` | DataCard itself: it styles the Card it wraps |
| `table/simple-table.tsx`, `table/resource-table/index.tsx`, `columns.tsx`, `pagination.tsx`, `table/resource-table-skeleton.tsx` | the shared tables style the primitives they wrap |
| `layout/command-palette.tsx` | glass search panel, not a dialog (same as popup-shell) |
| `analytics/live-view.tsx` | floating glass cards over the map |
| `growth/campaigns/whatsapp-template-card.tsx`, `email-content-card.tsx` | flat message previews inside a card |
| `growth/overview/top-source-cards.tsx` | Growth overview hero spacing |
| `mcp/consent-state.tsx`, `mcp/consent-form.tsx` | OAuth consent screen, its own padding |
| `settings/store-data-section.tsx` | red-bordered delete-store card |
| `shipments/create-shipment/courier-option.tsx` | courier drawer Figma frame (898:7790) |
| `app/(admin)/products/gift-cards/gift-cards-page.tsx` | empty state inside a padded card |
| `products/variants-card.tsx`, `variant-matrix.tsx`, `product-image-tile.tsx` | product page: wave 3 page pass 3 owns them |
| `apps/shopify-import/remaining-card.tsx` | edge-to-edge table inside a card |
| `media/media-library.tsx`, `themes/code/code-add-file-dialog.tsx`, `apps/automations/editor/editor-header.tsx` | borderless inputs in toolbars and title bars |
| `themes/customize/**` | theme customizer chrome |
| `inbox/conversations/composer.tsx` | borderless chat composer |
| `customers/customer-address-dialog.tsx` | boxed field set in the address dialog |

The plugin loads the Tailwind theme in a worker; on a busy machine the warning counts can differ
by one or two between runs. The guard lists the named type tokens explicitly so its errors do not.

## `server-only`

The `server-only` npm package throws unconditionally when the bundler resolving it does
not set the `"react-server"` export condition — which Next.js sets during its RSC/server
compilation, but **Bun and vitest do not**. Since `apps/worker` and every package's vitest
suite import `packages/core`, `packages/db`, `packages/auth`, the storage/payments/shipping
connector packages, and `packages/api` directly (not through Next), putting
`import 'server-only'` inside those *shared* packages would throw at import time under
`bun run` and `bun run test:sweeps`/`vitest` — breaking the worker and every test suite
that touches them.

So `server-only` is used only where it's safe: **app-level Next modules**, where Next
correctly sets the export condition either way (empty module server-side, hard error if a
client bundle ever pulls it in). Every module under `apps/admin/src/lib` and
`apps/storefront/src/lib` that value-imports a server package (or `@commerce/config`) starts
with `import 'server-only'`; the `server-only-guard` sweep (p) enforces it.

Tests that import those modules (the storefront's own vitest suite, and the api suite's
cross-store leak test, which walks every storefront loader) alias `server-only` to an empty
stub in their `vitest.config.ts` (`apps/storefront/test/server-only.ts`,
`packages/api/test/support/server-only.ts`). Without it the leak test would silently skip
every guarded loader (it `continue`s on import errors).

For the shared packages themselves (`packages/core`, `packages/db`, `packages/auth`,
storage/payments/shipping connectors, `packages/api`), the guardrail is **static, not
runtime**: the `client-imports-server` sweep above (plus `scripts/check-components.ts` for
`@commerce/core`/`@commerce/db`) forbids a `'use client'` module from value-importing them
at all, which is the actual failure mode `server-only` protects against in a Next app —
without the runtime footgun of breaking Bun/vitest consumers.

Proof this doesn't break anything: `apps/worker/src/index.ts` still bundles cleanly with
`bun build --target=bun` (`bun apps/worker/src/index.ts --help` also runs), and
`bun run test:sweeps` / `bun run typecheck` pass across all 30 packages.

## Router idiom: `can()` vs bare `storeProcedure`

Every `packages/api/src/routers/*.ts` handler that changes or reads store-wide data is
gated with `can(permission)` (`../procedures`), which requires the caller's role to hold
that grant. A few handlers also use the bare `storeProcedure` (no permission), deliberately:

- `appearance.get` / `appearance.setMine` — every store member may read and set their
  *own* accent colour pick; there is no permission to check because the data is
  self-scoped (keyed on `scope.userId`), not store-wide.
- `staff.me` — every member may read their own resolved role/permissions; same reasoning,
  it drives which controls the admin renders for the caller and touches no one else's data.
- `ai.status` — every member may read which AI buttons *they* see: four booleans (AI
  configured, and each feature on for the store and allowed by the caller's own role). Same
  reasoning as `staff.me`; usage, plan and the switches themselves sit behind
  `can(SETTINGS_READ)` / `can(SETTINGS_MANAGE)` (`ai.settings`, `ai.saveSettings`).
- `store.origin` — every member may read the store's public web address
  (`https://<live primary domain>`, `STOREFRONT_URL` only when it has none) that the admin's
  "View store", preview and share links start from. It is what every shopper already sees, and
  staff without `settings.read` (which `store.current` needs) must still get working links.

One more gate exists for handlers that serve several permission grains at once and check the
exact one themselves: `canAny([...])` (and `canDetached([...])` for model calls), which requires
the caller to hold **at least one** of the listed permissions. The AI assistant uses it:
`ai.assistant` admits a member whose role allows any assistant tool (each tool is then offered
only with its own permission), and `ai.approveAction` / `undoAction` / `reviseAction` /
`cancelAction` admit any action permission and then check the action's own permission (and, for
approve, edit and cancel, that the caller asked for it). Never use `canAny` as a looser `can`:
the handler must check the exact grain before it reads or writes store-wide data.

`appearance.setStoreDefault` is the one store-wide mutation in that router; it stays on
bare `storeProcedure` with an explicit `if (!context.scope.isOwner) throw ...` check rather
than `can()`, because "set the organisation's default accent" is owner-only by definition,
not a granular permission grain in the roles model (`packages/core/src/permissions`).

Rule: a handler may use bare `storeProcedure` only when it reads or writes data scoped to
the calling member themselves (`scope.userId`) and never another member's or the store's
shared data. Anything else — including an owner-only action — should either call
`can(permission)` or, if it truly has no corresponding permission grain, gate explicitly
on `scope.isOwner` the way `appearance.setStoreDefault` does, with a comment saying why.

## Running the sweeps

```sh
bun run test:sweeps          # all sweeps
bun run test:sweeps -- scripts/sweeps/service-layer.test.ts   # one sweep
```

They're plain vitest tests (`scripts/sweeps/vitest.config.ts`), so normal vitest flags
work (`--reporter=verbose`, `-t "no-orphans"`, etc).

## Testing fast

Coding is quick; the test loop is what agents wait on. Four things keep it short.

**1. Test only what changed.** `test` and `typecheck` are cached, so ask for the whole set and
let turbo skip what hasn't changed, or filter to the packages your branch touched:

```sh
bun run affected        # typecheck + test: packages changed since origin/dev, plus dependents
bun run turbo:shared run typecheck test --filter=@commerce/core   # one package
bun run test            # everything; unchanged packages are cache hits
```

`bun run affected` is `turbo run typecheck test --filter=...[origin/dev]` on the shared cache.
The filter follows package.json dependencies, so a change to `commerce.config.ts`,
`commerce.blocks.config.ts` or a plugin package (which core and everything above it import
through those files) is only fully covered by `bun run test`; there the cache hash does see it.
Skip `next build` unless you changed build config, routes or something only the bundler checks;
`typecheck` covers the rest.

**2. Parallel test files, one database per worker.** Database-backed packages (`api`, `auth`,
`core`, `db`, `plugin-back-in-stock`, `plugin-gst-invoices`, `plugin-shopify-import`) run
`TEST_WORKERS` files at once (default 3; `TEST_WORKERS=1` runs one at a time). Their
`globalSetup` (`prepareTestDatabases`, `packages/db/test/databases.ts`) migrates the package's
test database once and clones it per worker with `CREATE DATABASE … TEMPLATE`
(`commerce_test_<namespace>_<pkg>_w1`, `_w2`, …). A setup file
(`packages/config/src/test-worker.ts`) points each worker's `DATABASE_URL`,
`DATABASE_URL_OWNER` and `LOCAL_STORAGE_DIR` at its own copy, so `resetDb` in one file never
empties another file's rows. Copies are kept between runs and migrated like the template, so a
new migration reaches them; they are never dropped, because `DROP DATABASE` forces a Postgres
checkpoint that took minutes on the shared Docker volume while other suites were writing. To
clear a namespace's copies by hand, drop `commerce_test_<namespace>_*_w*`. The queue package's Redis tests run in parallel too, with
per-worker key prefixes. A new database-backed package does the same: `...parallelDbTests()` in
its `vitest.config.ts`, `prepareTestDatabases` in its global setup. Keep `TEST_WORKERS` at 3 or
below on the 15 GB machine while other agents build; each worker is a Node process and up to
two 10-connection pools.

`resetDb` (`@commerce/db/test`) runs before almost every test. It `DELETE`s from every table
with foreign-key triggers off for that transaction instead of `TRUNCATE`-ing ~110 tables:
~50 ms instead of ~2 s per test, which was most of the old suite time.

**3. Turbo caches `test` and `typecheck`.** A package's hash covers its own files, every
workspace package it depends on (so a migration in `packages/db/drizzle` re-runs every
database-backed suite), the root `.env.test`, and, for packages that depend on core, the plugin
graph (sweep `u`). The api suite also hashes `apps/storefront/src`, which the cross-store leak
test walks. `TEST_DB_NAMESPACE`, `TEST_WORKERS` and `VITEST_MAX_WORKERS` pass through without
changing the hash. Turbo never caches a failed run. `typecheck` is incremental
(`incremental: true` in `packages/config/tsconfig.base.json`), and its `*.tsbuildinfo` is a
cached output, so a cache hit also hands tsc its state for the next real run.

**4. One cache for every worktree.** `bun run test`, `typecheck`, `test:coverage`, `affected`
and `turbo:shared` go through `scripts/turbo.ts`, which sets `TURBO_CACHE_DIR` to the main
checkout's `.turbo/cache` (found with `git rev-parse --git-common-dir`). A result one worktree
computed is then a hit in every other worktree. Set `TURBO_CACHE_DIR` yourself to use another
folder (for example one shared by several clones); plain `bunx turbo …` uses the worktree's own
`.turbo/cache` unless that variable is set. `build` stays plain `turbo`, because the Docker
builds run it in a pruned tree without `scripts/`.

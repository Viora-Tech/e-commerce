import { z } from 'zod'
import { previousSecrets, workerUrl } from './env-runtime'
import { siteConfig } from './site'

/**
 * The platform's own email sending: one account for every store.
 * `SENDER_EMAIL_PROVIDER=dev` (default) checks sender domains offline and
 * sends nothing; `ses` needs the SES_* keys and PLATFORM_EMAIL_FROM; `resend`
 * needs RESEND_API_KEY and PLATFORM_EMAIL_FROM. Stores' own sender domains are
 * always SES identities (Resend carries only the platform address).
 */
const platformEmailShape = {
  SENDER_EMAIL_PROVIDER: z.enum(['dev', 'ses', 'resend']).default('dev'),
  /**
   * The other provider, tried when the first fails with a provider error (down,
   * throttled, paused). Needs that provider's keys too. Blank or `none`: no fallback.
   */
  SENDER_EMAIL_FALLBACK: z.enum(['none', 'ses', 'resend']).default('none'),
  /** Resend API key (`re_…`); "Sending access" is enough. */
  RESEND_API_KEY: z.string().min(1).optional(),
  /** The platform SES account (also used by the SES live test suite). */
  SES_REGION: z.string().min(1).optional(),
  SES_ACCESS_KEY_ID: z.string().min(1).optional(),
  SES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /**
   * Optional configuration set every store identity uses by default and every platform send
   * names (bounce/complaint events to SNS). Must exist in SES, or sends through SES fail.
   */
  SES_CONFIGURATION_SET: z.string().min(1).optional(),
  /**
   * ARN of the SNS topic the configuration set publishes bounces and complaints to. The worker's
   * `/webhooks/email/ses` accepts only messages from this exact topic; unset, it accepts none.
   * Not shape-checked here, so a typo never stops email sending; the webhook just refuses.
   */
  SES_EVENTS_TOPIC_ARN: z.string().min(1).optional(),
  /** The platform's verified sender, used until a store's own address is verified. */
  PLATFORM_EMAIL_FROM: z.string().email().optional(),
  /** Display name when a store has no name yet. */
  PLATFORM_EMAIL_NAME: z.string().min(1).default(siteConfig.brand.name),
}

/** Optional, and a blank value (compose's `${KEY:-}`) counts as unset. */
function optionalOrBlank<T extends z.ZodType>(inner: T) {
  return z.preprocess((v) => (v === '' ? undefined : v), inner.optional())
}

/** Comma-separated list, trimmed, lowercased, blanks dropped. */
const commaList = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  )

/**
 * The AI engine (`@commerce/ai`): one platform key for every store, merchants never bring
 * their own. `AI_PROVIDER` unset picks the gateway whose key is set (Vercel AI Gateway
 * first, then OpenRouter); with no key AI is off and the admin hides every AI button.
 * `mock` answers from a built-in fake model (local demos and screenshots, refused in
 * production); `off` turns AI off even with a key.
 */
const aiShape = {
  AI_PROVIDER: optionalOrBlank(z.enum(['gateway', 'openrouter', 'mock', 'off'])),
  /** Vercel AI Gateway key (https://vercel.com/ai-gateway). */
  AI_GATEWAY_API_KEY: optionalOrBlank(z.string().min(1)),
  /** OpenRouter key (https://openrouter.ai/keys). */
  OPENROUTER_API_KEY: optionalOrBlank(z.string().min(1)),
  /** Overrides the fast model (chat, tools, quick writing), e.g. `openai/gpt-4.1-mini`. Unset: the default in @commerce/ai `MODEL_TIERS`. */
  AI_MODEL: optionalOrBlank(z.string().min(3)),
  /** Overrides the stronger model used for long writing when a store picks "Best" quality. Unset: the default in `MODEL_TIERS`. */
  AI_MODEL_STRONG: optionalOrBlank(z.string().min(3)),
  /** Tool-calling rounds the assistant may take before it must answer (1-20). Unset: the feature default (6). */
  AI_MAX_STEPS: optionalOrBlank(z.coerce.number().int().min(1).max(20)),
  /** Store slugs on the unlimited AI plan, comma-separated (the platform's own stores, e.g. `waimers`). */
  AI_UNLIMITED_STORES: commaList,
}

/** `true` / `false` (also `1` / `0`, `yes` / `no`), any case. Anything else is refused. */
const flag = z
  .string()
  .default('false')
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no']))
  .transform((v) => v === 'true' || v === '1' || v === 'yes')

/**
 * The "Report a bug" button (test server only). On, every signed-in admin member sees it and
 * each report becomes a GitHub issue. With no token, development logs the would-be issue to
 * the server console instead; production refuses to start (the refine below).
 */
const bugReportShape = {
  BUG_REPORTS_ENABLED: flag,
  /**
   * Fine-grained GitHub token for the one repository, with only "Issues: Read and write".
   * Never a classic token or one with code access.
   */
  GITHUB_ISSUES_TOKEN: z.string().min(1).optional(),
  /** `owner/name` of the repository reports are filed in. */
  GITHUB_ISSUES_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .default('Viora-Tech/e-commerce'),
  /**
   * `owner/name` of the code (fix commits, releases to main). When it differs from
   * GITHUB_ISSUES_REPO, issues are public: no store, reporter or screenshot goes in them.
   */
  GITHUB_CODE_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .default('Viora-Tech/e-commerce'),
  /**
   * The secret of the repository's webhook (`<ADMIN_URL>/api/github/webhook`; events: Issues,
   * Issue comments, Pushes, Pull requests). Each delivery's `X-Hub-Signature-256` is checked
   * with it; unset, the route answers 404 and only the worker's poll moves report statuses.
   */
  GITHUB_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** The commit this build runs, shown on each bug report. Unset: SENTRY_RELEASE, then "unknown". */
  SOURCE_COMMIT: z.string().min(1).optional(),
}

/** Comma-separated platform domains; they and their subdomains cannot be connected as custom. */
const platformDomains = z
  .string()
  .default('localhost')
  .transform((s) =>
    s
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  )

/**
 * Comma-separated emails of the people who run Koomerce (VIORA INDIA staff); only they may open
 * the platform console (`/platform`). Blank or unset: nobody, the console answers "not found".
 */
const platformAdminEmails = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes('@')),
  )

/** SETTINGS_SECRET's development default. Public, so production refuses it (see `schema`). */
const DEV_SETTINGS_SECRET = 'dev-only-settings-secret'

/** RFC 5737 documentation address: the offline default, never a real server. */
const DOC_A_RECORD = '192.0.2.10'
/** The default CNAME target, for local work only. */
const DOC_CNAME_TARGET = 'shops.waimers.localhost'

/** Every env setting; split loaders (env-*.ts) pick from it. */
export const shape = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_URL_OWNER: z.string().url(),
  /**
   * `true` when DATABASE_URL goes through PgBouncer in transaction mode: queries are sent
   * unprepared, since a pooled server connection is shared between clients. Unset is direct.
   */
  DATABASE_POOLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /**
   * Postgres itself, for what pooling cannot carry: the storefront cache's LISTEN connection
   * stays open for good. Unset uses DATABASE_URL (right when that is direct).
   */
  DATABASE_URL_DIRECT: z.string().url().optional(),
  REDIS_URL: z.string().url(),
  WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  /** Image jobs the worker runs at once; unset uses `QUEUE_LIMITS.mediaProcess` (1, #1471). */
  MEDIA_PROCESS_CONCURRENCY: z.coerce.number().int().min(1).max(8).optional(),
  /** Most image jobs of one store at once (capped at the concurrency); unset uses `QUEUE_LIMITS.mediaProcess` (1). */
  MEDIA_PROCESS_PER_STORE: z.coerce.number().int().min(1).max(8).optional(),
  /** Cores the image pipeline may use; unset, every core but one (#1471). */
  MEDIA_CPUS: z.coerce.number().int().min(1).max(64).optional(),
  /**
   * Worker memory guard (apps/worker/src/memory-guard.ts). The limit comes from the container's
   * cgroup; this is the fallback when there is none (local runs). Percentages of that limit:
   * above SLOW bulk queues pause and the rest halve, above CRITICAL only payments, order emails
   * and the outbox keep running, below RESUME all resume; at EXIT for EXIT_AFTER_S seconds the
   * worker exits cleanly so Docker restarts it.
   */
  WORKER_MEMORY_LIMIT_MB: z.coerce.number().int().min(64).optional(),
  WORKER_MEMORY_SLOW_PCT: z.coerce.number().min(1).max(100).default(70),
  WORKER_MEMORY_CRITICAL_PCT: z.coerce.number().min(1).max(100).default(85),
  WORKER_MEMORY_RESUME_PCT: z.coerce.number().min(1).max(100).default(60),
  WORKER_MEMORY_EXIT_PCT: z.coerce.number().min(1).max(100).default(95),
  WORKER_MEMORY_EXIT_AFTER_S: z.coerce.number().int().min(5).default(60),
  /**
   * The Chromium the worker photographs theme home pages with (Themes page pictures). The worker
   * image installs Alpine's `chromium` at `/usr/bin/chromium-browser`; unset on a development
   * machine uses Playwright's own download (`bunx playwright install chromium`). Without a
   * browser the job logs and the Themes page keeps its placeholder.
   */
  THEME_SCREENSHOT_CHROMIUM: z.string().min(1).optional(),
  /**
   * Memory the storefront's render cache may hold (rendered theme sections and store data), in
   * MB; unset is 48. 0 turns the cache off (every page renders from the database).
   */
  STOREFRONT_CACHE_MB: z.coerce.number().int().min(0).max(4096).optional(),
  /**
   * Cache-miss theme renders one storefront process runs at once; the rest wait in line, shoppers
   * first and crawlers last (`apps/storefront/src/lib/render-gate.ts`). Unset is 4; 0 turns the
   * limit off.
   */
  STOREFRONT_RENDER_SLOTS: z.coerce.number().int().min(0).max(64).optional(),
  /**
   * How many may wait for a render slot before new visitors are turned away (a cached page, else
   * a 503 busy page that retries itself); shoppers with a cart or sign-in cookie may wait in a line
   * four times as long (`apps/storefront/src/lib/render-admission.ts`). Unset is 24; 0 turns the
   * cap off.
   */
  STOREFRONT_RENDER_QUEUE_MAX: z.coerce.number().int().min(0).max(10_000).optional(),
  /**
   * How long a shared cache (Cloudflare, a CDN) may keep a page for visitors without cookies,
   * in seconds (`s-maxage`); unset is 30. 0 keeps every page private.
   */
  STOREFRONT_EDGE_TTL: z.coerce.number().int().min(0).max(86_400).optional(),
  /**
   * `off` sends every page through React even for stores that switched Preferences › Storefront
   * speed on (plain HTML pages, docs/design/storefront-plain-html.md): the deployment-wide way
   * back. Unset follows each store's switch.
   */
  STOREFRONT_PLAIN_HTML: z.enum(['on', 'off']).optional(),
  /**
   * The Bun + Hono product page service (`apps/storefront-hono`), e.g. `http://storefront-hono:3200`.
   * Unset (the default) sends no page there, whatever a store's `delivery.honoProduct` switch says:
   * the deployment-wide way back. Set, the Next storefront forwards `/products/<handle>` of the
   * stores switched on and draws the page itself when the service fails or is slow.
   */
  STOREFRONT_HONO_URL: z.string().url().optional(),
  /** How long the Next storefront waits for the Hono service before drawing the page itself; unset is 3000. */
  STOREFRONT_HONO_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).optional(),
  /**
   * How many sections of an imported theme's page are sent first and drawn as the theme wrote
   * them; the rest stream in behind them in the same response, their images lazy and their
   * scripts started near the viewport. Unset is 3.
   */
  STOREFRONT_EAGER_SECTIONS: z.coerce.number().int().min(1).max(50).optional(),
  /** Better Auth signing secret. Required by the admin app only. */
  AUTH_SECRET: z.string().min(32).optional(),
  /** Public URL of the admin app, used as Better Auth's baseURL. */
  ADMIN_URL: z.string().url().default('http://localhost:3200'),
  /**
   * Platform storefront URL. Fallback only: store links use the store's live primary domain
   * (`storefrontOriginFor` in `@commerce/core`), this URL when a store has none, and always
   * in development (a localhost URL).
   */
  STOREFRONT_URL: z.string().url().default('http://localhost:3100'),
  /**
   * Branded, theme-free checkout origin subdomain (security audit D-01 phase B): when set (e.g.
   * `checkout`), a store checks out on `<CHECKOUT_SUBDOMAIN>.<its primary host>` instead of
   * `/checkout` on the store origin. Blank/unset keeps checkout same-origin (the default and the
   * instant rollback). A single DNS label only.
   */
  CHECKOUT_SUBDOMAIN: optionalOrBlank(
    z
      .string()
      .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, 'CHECKOUT_SUBDOMAIN must be a single DNS label'),
  ),
  /** Encrypts gateway credentials stored in store settings. */
  SETTINGS_SECRET: z.string().min(16).default(DEV_SETTINGS_SECRET),
  /**
   * Retired SETTINGS_SECRET value(s), comma-separated, kept only while
   * `scripts/rotate-secrets.ts --apply` re-encrypts everything under the new
   * SETTINGS_SECRET. Decryption tries these after the current key.
   */
  SETTINGS_SECRET_PREVIOUS: previousSecrets,
  /** The worker's public origin; server code reads it through `workerPublicUrl` (env-runtime.ts). */
  NEXT_PUBLIC_WORKER_URL: optionalOrBlank(workerUrl),
  /** Step-up re-auth (A5) for sensitive admin actions; off by default. Admin only (`apiHost`). */
  STEP_UP_ENFORCE: flag,
  /**
   * Encrypts backup archives (`scripts/backup-db.ts`). Separate from
   * SETTINGS_SECRET so a compromised app secret can't also open the backups.
   * Required in production; dev without it writes unencrypted backups.
   */
  BACKUP_ENCRYPTION_KEY: z.string().min(16).optional(),
  /**
   * Umami addresses the server may reach on a private network or over http (comma-separated
   * origins, e.g. our own `http://umami:3000`). Every other Umami address a store saves goes
   * through the SSRF guard (`@commerce/core/safe-fetch`): public https hosts only.
   */
  UMAMI_TRUSTED_ORIGINS: z.string().optional(),
  /**
   * Meilisearch addresses the server may reach on a private network or over http
   * (comma-separated origins, e.g. our own `http://meilisearch:7700`). Every other address a
   * store saves in the Meilisearch app goes through the SSRF guard: public https hosts only.
   */
  MEILISEARCH_TRUSTED_ORIGINS: z.string().optional(),
  /**
   * Chatwoot addresses the server may reach on a private network or over http (comma-separated
   * origins, e.g. `http://chatwoot:3000`). Every other address a store saves in the Chatwoot app
   * goes through the SSRF guard: public https hosts only.
   */
  CHATWOOT_TRUSTED_ORIGINS: z.string().optional(),
  /**
   * GrowthBook addresses the server may reach on a private network or over http (comma-separated
   * origins, e.g. our own `http://growthbook:3100`). Every other address a store saves goes
   * through the SSRF guard: public https hosts only.
   */
  GROWTHBOOK_TRUSTED_ORIGINS: z.string().optional(),
  /**
   * Razorpay Technology Partner OAuth app ("Connect Razorpay"). Both set turns
   * the one-click connect button on; unset, merchants paste API keys instead.
   * The app's redirect URL must be `<ADMIN_URL>/api/apps/razorpay/oauth/callback`.
   */
  RAZORPAY_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  RAZORPAY_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  /**
   * Checks custom domains' DNS and certificates. `dev` decides from the hostname, offline;
   * `dns` asks real DNS and does a TLS handshake (needs a real STOREFRONT_A_RECORD);
   * `cloudflare` asks Cloudflare for SaaS about each hostname (needs real STOREFRONT_* targets,
   * CLOUDFLARE_ZONE_ID and, on the admin and worker, CLOUDFLARE_API_TOKEN).
   */
  DOMAIN_PROVIDER: z.enum(['dev', 'dns', 'cloudflare']).default('dev'),
  /**
   * Cloudflare API token ("SSL and Certificates: Edit" on the SaaS zone, nothing else). Secret:
   * admin and worker only, so `createDomainProvider`, not this schema, refuses a missing one.
   */
  CLOUDFLARE_API_TOKEN: optionalOrBlank(z.string().min(1)),
  /**
   * Cloudflare API token with "Zone → Cache Purge: Purge" on the SaaS zone, nothing else. Secret:
   * worker only. Set, the worker purges a store's hostnames from Cloudflare's cache a few seconds
   * after its pages change (`@commerce/core` `domains/edge-purge.ts`), so `STOREFRONT_EDGE_TTL`
   * can be minutes instead of 30 seconds.
   */
  CLOUDFLARE_CACHE_PURGE_TOKEN: optionalOrBlank(z.string().min(1)),
  /** The id of the zone with Cloudflare for SaaS turned on. Not a secret. */
  CLOUDFLARE_ZONE_ID: optionalOrBlank(z.string().regex(/^[a-f0-9]{32}$/)),
  /**
   * The storefront server's public IPv4: an apex custom domain's A record must point at it
   * (a subdomain may too, instead of the CNAME). Default is a documentation address.
   */
  STOREFRONT_A_RECORD: z.ipv4().default(DOC_A_RECORD),
  /** Hostname a subdomain's CNAME must point at. */
  STOREFRONT_CNAME_TARGET: z.string().min(3).default(DOC_CNAME_TARGET),
  PLATFORM_DOMAINS: platformDomains,
  PLATFORM_ADMIN_EMAILS: platformAdminEmails,
  /**
   * Automatic HTTPS routes for custom domains (worker only). With all three set, a custom
   * domain whose DNS is verified is added to the storefront app in Dokploy (https, Let's
   * Encrypt, path `/`) and deleted again when the merchant removes it. Any one unset: the
   * step is skipped and routes are added by hand, as before.
   * `DOKPLOY_URL` is Dokploy's base URL (no `/api`); the key comes from Dokploy → Settings →
   * Profile → API/CLI and is only ever sent in the `x-api-key` header.
   */
  DOKPLOY_URL: optionalOrBlank(z.url({ protocol: /^https?$/ })),
  DOKPLOY_API_KEY: optionalOrBlank(z.string().min(1)),
  /** The storefront application's id in Dokploy (the `applicationId` in its URL). */
  DOKPLOY_STOREFRONT_APPLICATION_ID: optionalOrBlank(z.string().min(1)),
  /** The port the storefront container listens on (`next start --port 3100`). */
  DOKPLOY_STOREFRONT_PORT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(65535).default(3100),
  ),
  /**
   * Whose client-IP header per-IP rate limits believe (`@commerce/core` `clientIp`).
   * `none` (default): no forwarded header, only the peer address the server sees.
   * `cloudflare`: `cf-connecting-ip`, and only safe when the origin is firewalled to
   * Cloudflare's IP ranges (deployment runbook, "Lock the origin to Cloudflare").
   */
  TRUSTED_PROXY: z.enum(['cloudflare', 'none']).default('none'),
  /** Dev seed: this email becomes owner of the seeded Waimers store. */
  SEED_OWNER_EMAIL: z.string().email().optional(),
  /**
   * Who may sign up and create their own store. `open` (default since
   * 2026-10-28): anyone who signs in with no store yet can create one.
   * `invite`: only emails with a live `bun run platform:invite <email>`
   * invite. Never affects
   * staff invitations to an existing store, which always work.
   */
  MERCHANT_SIGNUP_MODE: z.enum(['invite', 'open']).default('open'),
  /**
   * "Continue with Google" for merchants and staff on the admin login page (a Google Cloud
   * OAuth web client). Both set turns the button on; either blank hides it
   * (`merchantGoogleSignIn`). The authorised redirect URI is
   * `<ADMIN_URL>/api/auth/callback/google`. Not the shopper keys below.
   */
  MERCHANT_GOOGLE_CLIENT_ID: optionalOrBlank(z.string().min(1)),
  MERCHANT_GOOGLE_CLIENT_SECRET: optionalOrBlank(z.string().min(1)),
  /**
   * App-store reviewers (Shopify, Meta) cannot receive a sign-in code, so one existing member may
   * also sign in with a password. Both set turns "Sign in with a password" on for that email
   * only (`reviewerSignIn`); either blank leaves it off. The member must already exist (invite
   * them to the review store first). Never a real merchant's email.
   */
  REVIEWER_LOGIN_EMAIL: optionalOrBlank(z.string().email()),
  REVIEWER_LOGIN_PASSWORD: optionalOrBlank(z.string().min(20)),
  /**
   * The Google Search Console app's OAuth web client (scope `webmasters`). Both blank: the app
   * uses the MERCHANT_GOOGLE_* client instead; set these to keep Search Console in its own
   * Google Cloud project (its own consent screen and verification). The authorised redirect
   * URI is `<ADMIN_URL>/api/apps/google-search-console/oauth/callback`.
   */
  GOOGLE_SEARCH_CONSOLE_CLIENT_ID: optionalOrBlank(z.string().min(1)),
  GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET: optionalOrBlank(z.string().min(1)),
  /** Older names of the two above; the new names win when both are set. */
  GSC_GOOGLE_CLIENT_ID: optionalOrBlank(z.string().min(1)),
  GSC_GOOGLE_CLIENT_SECRET: optionalOrBlank(z.string().min(1)),
  /**
   * Sales channels → Google: the Google Merchant Center connection's OAuth web client (scope
   * `content`). Both blank: the MERCHANT_GOOGLE_* client is used. The authorised redirect URI is
   * `<ADMIN_URL>/api/channels/google/callback`.
   */
  GMC_GOOGLE_CLIENT_ID: optionalOrBlank(z.string().min(1)),
  GMC_GOOGLE_CLIENT_SECRET: optionalOrBlank(z.string().min(1)),
  /**
   * Sales channels → Facebook, Instagram and WhatsApp: the platform's Meta app (Facebook Login
   * for Business, with catalog_management and business_management approved in App Review).
   * Either blank keeps "Connect" as a request instead. The valid OAuth redirect URI is
   * `<ADMIN_URL>/api/channels/meta/callback`.
   */
  META_APP_ID: optionalOrBlank(z.string().min(1)),
  META_APP_SECRET: optionalOrBlank(z.string().min(1)),
  /** Meta Login for Business configuration ids: catalog (system user token), WhatsApp Embedded Signup. */
  META_LOGIN_CONFIG_ID: optionalOrBlank(z.string().min(1)),
  META_WHATSAPP_CONFIG_ID: optionalOrBlank(z.string().min(1)),
  /** Login for Business configuration "Koomerce social" (Social posting app); blank hides Connect. */
  META_SOCIAL_CONFIG_ID: optionalOrBlank(z.string().min(1)),
  /** Typed again as the Verify token of the Meta app's webhook (`<worker>/webhooks/platform/meta`). */
  META_WEBHOOK_VERIFY_TOKEN: optionalOrBlank(z.string().min(16)),
  /** The Koomerce Shopify app (`integrations/shopify`); the secret also signs its webhooks. */
  SHOPIFY_APP_CLIENT_ID: optionalOrBlank(z.string().min(1)),
  SHOPIFY_APP_CLIENT_SECRET: optionalOrBlank(z.string().min(1)),
  /** `<slug>.<PLATFORM_STORE_DOMAIN>` becomes a new store's primary domain. */
  PLATFORM_STORE_DOMAIN: z.string().min(1).default('waimers.store'),
  /**
   * The one platform login domain every store's "Continue with Google / Apple / Facebook"
   * goes through (the storefront app answers it). Default `https://accounts.<PLATFORM_STORE_DOMAIN>`.
   * Provider redirect URIs are `<ACCOUNTS_URL>/oauth/<provider>/callback`.
   */
  ACCOUNTS_URL: z.string().url().optional(),
  /** The platform's own shopper sign-in apps. Unset: merchants can still add their own. */
  SHOPPER_GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  SHOPPER_GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  /** Apple Services ID, team, key id and the .p8 private key (PEM, `\n` escapes allowed). */
  SHOPPER_APPLE_SERVICES_ID: z.string().min(1).optional(),
  SHOPPER_APPLE_TEAM_ID: z.string().min(1).optional(),
  SHOPPER_APPLE_KEY_ID: z.string().min(1).optional(),
  SHOPPER_APPLE_PRIVATE_KEY: z.string().min(1).optional(),
  SHOPPER_FACEBOOK_APP_ID: z.string().min(1).optional(),
  SHOPPER_FACEBOOK_APP_SECRET: z.string().min(1).optional(),
  /** Truecaller partner key and app name from the Truecaller developer portal (web SDK). */
  SHOPPER_TRUECALLER_PARTNER_KEY: z.string().min(1).optional(),
  SHOPPER_TRUECALLER_PARTNER_NAME: z.string().min(1).optional(),
  /**
   * The platform's own store that sells plans. A paid order there with a product tagged
   * `platform-plan` gives the buyer's email a signup invite. Unset: nothing happens.
   */
  PLATFORM_SALES_STORE_ID: z.string().uuid().optional(),
  /**
   * UPI AutoPay for plans (Settings → Plan & billing): the platform's own Razorpay account with
   * Subscriptions enabled. All three set turns AutoPay on. The webhook URL is
   * `<ADMIN_URL>/api/billing/autopay-webhook` (events: subscription.*).
   */
  PLATFORM_RAZORPAY_KEY_ID: optionalOrBlank(z.string().min(1)),
  PLATFORM_RAZORPAY_KEY_SECRET: optionalOrBlank(z.string().min(1)),
  PLATFORM_RAZORPAY_WEBHOOK_SECRET: optionalOrBlank(z.string().min(1)),
  /**
   * Staff browser push (Account → Notifications → Push): the VAPID key pair from
   * `bunx web-push generate-vapid-keys`, the same pair on the admin and the worker. Both keys
   * set turns push on; changing them makes every member turn push on again on each device.
   * VAPID_SUBJECT is a `mailto:` or `https:` contact the push services may use.
   */
  VAPID_PUBLIC_KEY: optionalOrBlank(z.string().min(20)),
  VAPID_PRIVATE_KEY: optionalOrBlank(z.string().min(20)),
  VAPID_SUBJECT: optionalOrBlank(z.string().regex(/^(mailto:|https:)/)),
  /** GlitchTip (or Sentry) DSN. Error tracking is entirely off, in every app, unless this is set. */
  SENTRY_DSN: z.string().url().optional(),
  /** Free-text environment tag on every event, e.g. production, staging. Defaults by NODE_ENV. */
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  /** Release tag on every event, e.g. a git SHA. Unset means Sentry leaves it out. */
  SENTRY_RELEASE: z.string().min(1).optional(),
  /**
   * Structured logs (evlog): the full OTLP/HTTP logs URL, e.g. OpenObserve's
   * `https://<host>/api/default/v1/logs`. Unset: logs go to stdout only. docs/ops/logging.md.
   */
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: optionalOrBlank(z.url({ protocol: /^https?$/ })),
  /** Headers for that endpoint, OTel style: `Authorization=Basic%20<base64>` (comma-separated, URL-encoded). */
  OTEL_EXPORTER_OTLP_HEADERS: optionalOrBlank(z.string().min(1)),
  /** Percent (0–100) of ordinary successful requests and jobs kept. Errors and slow ones are always kept. Default 20 in production, 100 elsewhere. */
  LOG_SAMPLE_RATE: optionalOrBlank(z.coerce.number().min(0).max(100)),
  /** Cloudflare R2 credentials the backup script uploads to. Independent of a store's own R2 app config. */
  BACKUP_R2_ACCOUNT_ID: z.string().min(1).optional(),
  BACKUP_R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  BACKUP_R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  BACKUP_R2_BUCKET: z.string().min(1).optional(),
  /** Write backups to this local folder instead of R2. Takes priority over BACKUP_R2_* when set. */
  BACKUP_LOCAL_DIR: z.string().min(1).optional(),
  /**
   * Who hears when the nightly backup fails (comma-separated). Blank: PLATFORM_ADMIN_EMAILS.
   */
  BACKUP_ALERT_EMAIL: platformAdminEmails,
  /** Where the backup alert keeps its counts between attempts. */
  BACKUP_ALERT_STATE_FILE: z.string().min(1).default('/tmp/backup-alert.json'),
  /** Folder the built-in local storage provider reads and writes. Default ./.data/uploads. */
  LOCAL_STORAGE_DIR: z.string().min(1).optional(),
  ...platformEmailShape,
  ...aiShape,
  ...bugReportShape,
  NODE_ENV: z.string().optional(),
})

const schema = shape
  .refine((e) => !(e.NODE_ENV === 'production' && e.SETTINGS_SECRET === DEV_SETTINGS_SECRET), {
    // The default is public (it is in this file). In production it would encrypt every
    // store's gateway keys and sign every token with a value anyone can read; a blank or
    // missing SETTINGS_SECRET must stop the app, never fall back to it.
    message: 'SETTINGS_SECRET is required in production (16+ random characters)',
    path: ['SETTINGS_SECRET'],
  })
  .refine((e) => e.DOMAIN_PROVIDER !== 'dns' || e.STOREFRONT_A_RECORD !== DOC_A_RECORD, {
    // Merchants would be told to point their domain at a documentation address.
    message: 'DOMAIN_PROVIDER=dns needs the server IPv4 in STOREFRONT_A_RECORD',
    path: ['STOREFRONT_A_RECORD'],
  })
  .refine(
    (e) =>
      e.DOMAIN_PROVIDER !== 'cloudflare' ||
      (e.STOREFRONT_A_RECORD !== DOC_A_RECORD &&
        e.STOREFRONT_CNAME_TARGET !== DOC_CNAME_TARGET &&
        e.CLOUDFLARE_ZONE_ID !== undefined),
    {
      // Not the token: the storefront loads this schema too and must never hold it.
      message:
        'DOMAIN_PROVIDER=cloudflare needs a real STOREFRONT_A_RECORD and STOREFRONT_CNAME_TARGET, and CLOUDFLARE_ZONE_ID',
      path: ['DOMAIN_PROVIDER'],
    },
  )
  .refine(
    (e) => !(e.BUG_REPORTS_ENABLED && !e.GITHUB_ISSUES_TOKEN && e.NODE_ENV === 'production'),
    {
      // In production a report must reach GitHub; a console line nobody reads would lose it.
      message:
        'BUG_REPORTS_ENABLED=true in production needs GITHUB_ISSUES_TOKEN (a fine-grained token with only Issues: write on GITHUB_ISSUES_REPO)',
      path: ['GITHUB_ISSUES_TOKEN'],
    },
  )

export type Env = z.infer<typeof schema>

/**
 * A blank value means "not set", for every key: Dokploy's editor and compose's `${KEY:-}` both
 * hand an empty string for an option the operator left empty, and an optional `.url()` or
 * `.min(1)` would otherwise refuse to boot on it. Required keys left blank still fail, as missing.
 */
export function withoutBlanks(
  source: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || value.trim() === '') continue
    out[key] = value
  }
  return out
}

export function loadEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(withoutBlanks(source))
  if (!result.success) {
    // Key names only, never values; a cross-key rule adds its sentence so the fix is obvious.
    const keys = result.error.issues
      .map((i) => (i.code === 'custom' ? `${i.path.join('.')} (${i.message})` : i.path.join('.')))
      .join(', ')
    throw new Error(`Invalid environment: ${keys}`)
  }
  return result.data
}

/**
 * SOURCE OF TRUTH KEYWORDS: settingsSecret, SETTINGS_SECRET
 * WHAT:  The current SETTINGS_SECRET (signs links/tokens, encrypts provider settings).
 * WHY:   One reader instead of a `const secret = () => loadEnv(process.env).SETTINGS_SECRET`
 *        per router; read per call, not cached, so tests can swap the env. Rotation
 *        (SETTINGS_SECRET_PREVIOUS) stays with the callers that decrypt.
 * WHERE: API routers, storefront pages/actions; guarded by the duplicate-helpers sweep.
 */
export function settingsSecret(): string {
  return loadEnv(process.env).SETTINGS_SECRET
}

export { loadBackupAlertEnv } from './env-backup-alert'
export { previousSettingsSecrets, workerPublicUrl } from './env-runtime'
export { merchantGoogleSignIn, reviewerSignIn } from './env-sign-in'

const platformEmailSchema = z.object({ ...platformEmailShape, PLATFORM_DOMAINS: platformDomains })

export type PlatformEmailEnv = z.infer<typeof platformEmailSchema>

/**
 * Just the platform email keys, for code that must not require the database
 * URLs (the send path in `@commerce/core`). Throws on a malformed value.
 */
export function loadPlatformEmailEnv(source: Record<string, string | undefined>): PlatformEmailEnv {
  const result = platformEmailSchema.safeParse(withoutBlanks(source))
  if (!result.success) {
    const keys = result.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`Invalid environment: ${keys}`)
  }
  return result.data
}

const backupSchema = shape.pick({
  DATABASE_URL_OWNER: true,
  NODE_ENV: true,
  BACKUP_ENCRYPTION_KEY: true,
  BACKUP_R2_ACCOUNT_ID: true,
  BACKUP_R2_ACCESS_KEY_ID: true,
  BACKUP_R2_SECRET_ACCESS_KEY: true,
  BACKUP_R2_BUCKET: true,
  BACKUP_LOCAL_DIR: true,
})

export type BackupEnv = z.infer<typeof backupSchema>

/**
 * Only what `scripts/backup-db.ts` and `scripts/restore-db.ts` read: the backup job runs as its
 * own small app and should not need the app's other secrets (SETTINGS_SECRET, REDIS_URL…) just
 * to pass the full schema. Blank values count as unset, as in `loadEnv`. Key names only in errors.
 */
export function loadBackupEnv(source: Record<string, string | undefined>): BackupEnv {
  const result = backupSchema.safeParse(withoutBlanks(source))
  if (!result.success) {
    const keys = result.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`Invalid environment: ${keys}`)
  }
  return result.data
}

const aiSchema = z.object({ ...aiShape, NODE_ENV: z.string().optional() })

export type AiEnv = z.infer<typeof aiSchema>

/**
 * Just the AI engine's keys, for `@commerce/ai`, which must not require the database URLs.
 * Read per call (not cached) so tests can swap the env. Throws on a malformed value.
 */
export function loadAiEnv(source: Record<string, string | undefined>): AiEnv {
  const result = aiSchema.safeParse(source)
  if (!result.success) {
    const keys = result.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`Invalid environment: ${keys}`)
  }
  return result.data
}

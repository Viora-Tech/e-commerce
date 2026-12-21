/**
 * SOURCE OF TRUTH: which writes invalidate the storefront's caches.
 * WHAT: the Postgres channel the storefront LISTENs on, the tables whose rows a storefront page
 *   renders (each carries the `storefront_cache_notify` trigger, migration 0115), and every other
 *   table with a `store_id`, with the reason it never changes a page.
 * WHY: the storefront caches rendered sections and store data per store (apps/storefront
 *   `lib/cache-stamp.ts`). A trigger catches every write path (admin, worker, importers, scripts)
 *   where hooks in the services would miss some. `test/storefront-cache.test.ts` fails when a new
 *   table with a `store_id` is in neither list, so a new table is always classified on purpose.
 */

import postgres from 'postgres'

/**
 * The NOTIFY channel. Payload: the store id, `<store id>:soft` for a write that may wait, or
 * `<store id>:stock` for a write that only moved stock (see `StoreChangeKind`).
 */
export const STOREFRONT_CACHE_CHANNEL = 'storefront_cache'

/**
 * The payload a storefront process sends when it starts (`announceStorefrontStart`): a new build
 * may be live, and pages a CDN still holds point at the old build's scripts. Not a store id, so
 * store caches ignore it; the worker's edge purge (`apps/worker/src/edge-purge.ts`) hears it.
 */
export const STOREFRONT_START_PAYLOAD = 'storefront-start'

/** Suffix on a soft notification (media processing): applied at most once a minute per store. */
const STOREFRONT_CACHE_SOFT = ':soft'

/** Suffix on a stock notification (`inventory_level`, a discount's use count): migration 0303. */
const STOREFRONT_CACHE_STOCK = ':stock'

/**
 * The session name of a listener that understands `:stock`. Code from before 0303 listens as
 * `storefront-cache`; while one of those is connected, the trigger keeps sending the plain store
 * id, so the storefront and the worker can be deployed (or rolled back) in any order. Adding a
 * payload that older code would ignore? Give the listener a new name and teach the trigger too.
 */
export const STOREFRONT_LISTENER_NAME = 'storefront-cache-v2'

/**
 * What a write did to a store's pages:
 * - `hard`: something a page shows was edited; no page from before it may be served again.
 * - `soft`: media processing; pages follow once it settles.
 * - `stock`: only stock moved (a sale, a restock); a page from before it may be shown for a few
 *   seconds while the new one is drawn. Never used to decide a purchase: the cart and the order
 *   read stock from the database.
 */
export type StoreChangeKind = 'hard' | 'soft' | 'stock'

/**
 * Tables a storefront page reads. A write to any of them drops that store's cached pages at once
 * (`media` softly: the worker updates rows as images finish processing). The `store` row itself
 * has its own trigger, which ignores the order counter and the admin's accent colour. So do
 * `inventory_level` and `discount` (0303): a stock move or a counted use is a `stock` change.
 */
export const STOREFRONT_CACHE_TABLES = [
  'article',
  'back_in_stock_settings',
  'blog',
  'business',
  // Cart drawer & upsells app (0276): the live drawer every page draws.
  'cart_drawer',
  'cart_suggestion',
  'cart_suggestion_never',
  'catalog',
  'catalog_collection',
  'catalog_price',
  'catalog_product',
  'collection',
  'collection_product',
  'discount',
  'gst_registration',
  'inventory_level',
  'location',
  // Markets (0177): which currency, language and prices a page shows.
  'market',
  'market_region',
  'media',
  'metafield',
  'metafield_definition',
  'metaobject',
  'metaobject_definition',
  'navigation_menu',
  'page',
  // Pixels app: the pixel ids the storefront initialises (0164).
  'pixel_connection',
  // Pre-orders (0208, trigger 0212): campaign button, badge, price and notes.
  'preorder_campaign',
  'product',
  'product_media',
  'product_option',
  'product_option_value',
  // Search & discovery (0209): hand-picked recommendations, search pins and boosts.
  'product_recommendation',
  // Quantity breaks app (0302): the tier cards on product pages.
  'quantity_break_deal',
  'review',
  'review_media',
  // Reviews app (0203): the AI summary and answered questions on product pages.
  'review_question',
  'review_summary',
  // A/B rollouts (0210): a running test picks the theme its Treatment visitors see.
  'rollout',
  'search_boost',
  'search_pin',
  // Shipping profiles: which rates the cart's free-shipping line reads (0193).
  'shipping_profile',
  'shipping_profile_product',
  // Variants placed in a profile on their own (0230).
  'shipping_profile_variant',
  'shipping_rate',
  'shipping_zone',
  'store_domain',
  'theme',
  'theme_file',
  'theme_import',
  'theme_template',
  'theme_version',
  // Content in other languages (Markets, 0177).
  'translation',
  'url_redirect',
  'variant',
  'variant_media',
  'variant_option_value',
] as const

/** Of the tables above, the ones whose writes are soft (see `STOREFRONT_CACHE_SOFT`). */
export const STOREFRONT_CACHE_SOFT_TABLES = ['media'] as const

const SHOPPER = 'shopper or order data: personal pages are never cached'
const ADMIN = 'admin-only data no storefront page shows'
const LOG = 'history or usage log; the current value lives in another table'

/** Every other table with a `store_id`: writes here never change a cached page. */
export const STOREFRONT_CACHE_EXEMPT: Record<string, string> = {
  cookie_banner_day: LOG,
  imported_traffic_day: ADMIN,
  address: SHOPPER,
  ai_action: ADMIN,
  ai_credit_topup: ADMIN,
  ai_job: ADMIN,
  ai_job_item: ADMIN,
  ai_settings: ADMIN,
  ai_usage: LOG,
  analytics_target: ADMIN,
  api_activity: LOG,
  api_auth_code: ADMIN,
  api_grant: ADMIN,
  app_installation: ADMIN,
  app_purchase: ADMIN,
  autopay_mandate: ADMIN,
  back_in_stock_signup: SHOPPER,
  back_in_stock_usage: LOG,
  // 404 hits the storefront records for the admin's Broken links tab (0263).
  broken_link: LOG,
  bug_report: ADMIN,
  cart: SHOPPER,
  cart_line: SHOPPER,
  // Cart drawer & upsells app (0278): the funnel events behind the app's analytics.
  cart_upsell_event: LOG,
  channel_connection: ADMIN,
  channel_listing: LOG,
  // Customers > Companies (0280): a B2B buyer's details, shown only in the admin.
  company: SHOPPER,
  contact_message: SHOPPER,
  cookie_consent: SHOPPER,
  courier_order: ADMIN,
  courier_saved_order: ADMIN,
  // Delivery options app (0190): read live by checkout, which is never cached.
  delivery_option: ADMIN,
  delivery_route_rule: ADMIN,
  delivery_route_setting: ADMIN,
  // Which checkout drafts each member has opened (0237): the admin's Drafts badge only.
  draft_seen: ADMIN,
  courier_wallet_balance: ADMIN,
  customer: SHOPPER,
  customer_address: SHOPPER,
  customer_identity: SHOPPER,
  customer_login_code: SHOPPER,
  customer_login_ticket: SHOPPER,
  customer_note: ADMIN,
  customer_otp: SHOPPER,
  customer_passkey: SHOPPER,
  customer_segment: ADMIN,
  customer_session: SHOPPER,
  data_request: SHOPPER,
  // Search & discovery (0209): search and recommendation events for the app's Overview.
  discovery_event: LOG,
  discount_usage: LOG,
  document_template: ADMIN,
  email_feedback_event: LOG,
  // Settings → Notifications → Edit design: read by the worker when an email goes out.
  email_template_design: ADMIN,
  email_suppression: ADMIN,
  home_card: ADMIN,
  home_card_run: LOG,
  media_folder: ADMIN,
  web_vital: LOG,
  experiment_event: LOG,
  fulfillment_order: SHOPPER,
  fulfillment_order_line: SHOPPER,
  gift_card: SHOPPER,
  gift_card_transaction: LOG,
  store_credit_account: SHOPPER,
  store_credit_entry: LOG,
  inbound_shipment: ADMIN,
  inbox_ai_event: ADMIN,
  inbox_block: ADMIN,
  inbox_conversation: 'chat threads load in the widget, never in a cached page',
  inbox_knowledge: ADMIN,
  inbox_message: 'chat messages load in the widget, never in a cached page',
  inbox_quick_reply: ADMIN,
  inventory_adjustment: LOG,
  invoice: SHOPPER,
  invoice_batch: ADMIN,
  invoice_line: SHOPPER,
  invoice_period: ADMIN,
  invoice_sequence: ADMIN,
  invoice_settings: ADMIN,
  // GST invoices (0273): the snapshots an edit of an issued invoice replaced.
  invoice_version: LOG,
  // GST invoices (0311): delivery challans, seen only in the admin.
  delivery_challan: ADMIN,
  // Contracts with companies (0313): the signing page reads the contract live, never cached.
  company_contract: 'read only by the private signing link, which is never cached',
  company_contract_event: LOG,
  company_contract_signer: ADMIN,
  // Loyalty v2 (0270). The signed-out program (tiers, ways to earn, rewards, campaigns) is cached
  // for a minute by time in apps/storefront `lib/loyalty-view.ts`, not by this trigger; the rest
  // is one shopper's points, shown only on their own account pages and in the widget's API.
  loyalty_campaign: 'the signed-out loyalty program is cached by time (a minute), not by trigger',
  loyalty_earn_rule: 'the signed-out loyalty program is cached by time (a minute), not by trigger',
  loyalty_entry: LOG,
  loyalty_member: SHOPPER,
  loyalty_notification: SHOPPER,
  loyalty_redemption: SHOPPER,
  loyalty_referral: SHOPPER,
  loyalty_reward: 'the signed-out loyalty program is cached by time (a minute), not by trigger',
  loyalty_tier: 'the signed-out loyalty program is cached by time (a minute), not by trigger',
  loyalty_tier_change: LOG,
  marketing_automation: ADMIN,
  marketing_automation_run: LOG,
  marketing_campaign: ADMIN,
  marketing_consent_event: LOG,
  marketing_email_template: ADMIN,
  marketing_message: SHOPPER,
  marketing_session: SHOPPER,
  // Browse abandonment (0201): which products a known shopper looked at; no page shows it.
  product_view: SHOPPER,
  member_push_subscription: ADMIN,
  newsletter_signup: SHOPPER,
  notification: SHOPPER,
  order: SHOPPER,
  order_line: SHOPPER,
  order_note: SHOPPER,
  order_replacement: ADMIN,
  outbox_event: LOG,
  payment: SHOPPER,
  payment_event: LOG,
  // Gateway health (0234): read only by checkout, which is per shopper and never cached.
  payment_gateway_health: LOG,
  // Classified with the Pixels PR (they were missing): Affiliates, Automations, Profit, platform apps.
  affiliate: "an affiliate's own pages are personal and never cached",
  affiliate_blocklist: ADMIN,
  affiliate_click_day: ADMIN,
  affiliate_code: "an affiliate's codes show on their own dashboard, never in a cached page",
  affiliate_commission: ADMIN,
  affiliate_creative: "creatives show on an affiliate's own dashboard, never in a cached page",
  affiliate_order_terms: ADMIN,
  affiliate_payout: ADMIN,
  affiliate_program:
    'read only by the affiliate signup page, which is per shopper and never cached',
  automation_run: LOG,
  automation_run_record: LOG,
  automation_secret: ADMIN,
  automation_step_run: LOG,
  automation_usage: LOG,
  automation_version: ADMIN,
  automation_workflow: ADMIN,
  monthly_expense: ADMIN,
  platform_account: ADMIN,
  pixel_event_day: LOG,
  pixel_event_log: LOG,
  plan_payment: ADMIN,
  privacy_audit_event: LOG,
  purchase_charge: ADMIN,
  purchase_charge_split: ADMIN,
  purchase_document: ADMIN,
  purchase_order: ADMIN,
  purchase_order_line: ADMIN,
  purchase_order_receipt: ADMIN,
  purchase_order_receipt_line: ADMIN,
  refund: SHOPPER,
  return_request: SHOPPER,
  return_request_line: SHOPPER,
  // Exchanges and warranty (0304): what the shop asked of a brand, shown only in the admin.
  brand_claim: ADMIN,
  // Warranty lengths (0304): read only by the signed-in order and claim pages, never cached.
  warranty_rule: 'read only by the shopper account pages, which are per shopper and never cached',
  review_request: SHOPPER,
  role: ADMIN,
  role_approval: ADMIN,
  role_permission: ADMIN,
  // The changes a rollout applies (theme, discounts, checkout) write their own tables, which notify.
  // An A/B rollout's start and end write `rollout`, which is a page table (0210).
  rollout_ab_event: LOG,
  rollout_change: ADMIN,
  saved_report: ADMIN,
  search_console_row: ADMIN,
  sender_email: ADMIN,
  seo_weekly_snapshot: ADMIN,
  serial_batch: ADMIN,
  serial_event: ADMIN,
  serial_number: ADMIN,
  serial_unit: ADMIN,
  shipment: SHOPPER,
  shipment_manifest: ADMIN,
  shipment_shared_order: SHOPPER,
  shipment_pickup: ADMIN,
  shipment_webhook_event: LOG,
  shopify_import_connection: ADMIN,
  shopify_import_issue: ADMIN,
  shopify_import_mapping: ADMIN,
  shopify_import_run: ADMIN,
  short_link: 'short links redirect before any page renders',
  short_link_click_day: LOG,
  // Social posting app (0275): connected accounts, posts and auto-post rules; admin and worker only.
  social_account: ADMIN,
  social_automation: ADMIN,
  social_post: ADMIN,
  social_post_target: ADMIN,
  // Settings → Activity log (0192): who changed what; the storefront never reads it.
  store_activity: ADMIN,
  store_counter: 'running numbers (the next order number); no page shows them',
  store_export: ADMIN,
  store_plan: ADMIN,
  store_invitation: ADMIN,
  store_member: ADMIN,
  stock_request: ADMIN,
  supplier: ADMIN,
  theme_file_version: LOG,
  transfer: ADMIN,
  transfer_line: ADMIN,
  usage_bill: ADMIN,
  // Its trigger rewrites the bundle's `inventory_level` rows, which are rendered.
  variant_component: ADMIN,
}

/** Parses a notification payload; null for anything that is not one of ours. */
export function parseStorefrontCachePayload(
  payload: string,
): { storeId: string; kind: StoreChangeKind } | null {
  const kind = payload.endsWith(STOREFRONT_CACHE_SOFT)
    ? 'soft'
    : payload.endsWith(STOREFRONT_CACHE_STOCK)
      ? 'stock'
      : 'hard'
  const storeId = kind === 'hard' ? payload : payload.slice(0, -(kind.length + 1))
  return UUID.test(storeId) ? { storeId, kind } : null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type StorefrontCacheHandlers = {
  /** A write to a rendered table of this store committed. */
  onChange: (storeId: string, kind: StoreChangeKind) => void
  /** Listening (again). Anything before this may have been missed. */
  onLive: () => void
  /** The connection dropped; notifications are missed until `onLive`. */
  onLost: () => void
  /** A storefront process started (`STOREFRONT_START_PAYLOAD`). */
  onStorefrontStart?: (() => void) | undefined
}

/**
 * Listens on `STOREFRONT_CACHE_CHANNEL` over one dedicated connection, reconnecting with backoff
 * (1 s doubling to 30 s) for as long as the process runs. postgres.js's own `listen` re-listens
 * once after a drop and gives up silently if that fails, which would leave a cache trusting a
 * dead listener; this one reports every loss and keeps trying.
 */
export function listenStorefrontCache(
  url: string,
  handlers: StorefrontCacheHandlers,
): { close: () => Promise<void> } {
  let retryMs = 1_000
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  const options = {
    max: 1,
    idle_timeout: 0,
    max_lifetime: null,
    connection: { application_name: STOREFRONT_LISTENER_NAME },
    onclose: () => {
      handlers.onLost()
      retry()
    },
    // Implemented by postgres.js (its own `listen` uses it) but missing from its types.
    onnotify: (channel: string, payload: string) => {
      if (channel !== STOREFRONT_CACHE_CHANNEL) return
      if (payload === STOREFRONT_START_PAYLOAD) {
        handlers.onStorefrontStart?.()
        return
      }
      const parsed = parseStorefrontCachePayload(payload)
      if (parsed) handlers.onChange(parsed.storeId, parsed.kind)
    },
  }
  const sql = postgres(url, options as postgres.Options<Record<string, never>>)
  const listen = async () => {
    timer = null
    if (closed) return
    try {
      await sql.unsafe(`listen ${STOREFRONT_CACHE_CHANNEL}`)
      retryMs = 1_000
      handlers.onLive()
    } catch {
      handlers.onLost()
      retry()
    }
  }
  const retry = () => {
    if (closed || timer) return
    timer = setTimeout(listen, retryMs)
    timer.unref?.()
    retryMs = Math.min(retryMs * 2, 30_000)
  }
  void listen()
  return {
    close: async () => {
      closed = true
      if (timer) clearTimeout(timer)
      await sql.end({ timeout: 1 })
    },
  }
}

/**
 * Tells listeners a storefront process started (see `STOREFRONT_START_PAYLOAD`). One short
 * connection; a failure is the caller's to log, never a reason not to boot.
 */
export async function announceStorefrontStart(url: string): Promise<void> {
  const sql = postgres(url, { max: 1, idle_timeout: 1, connect_timeout: 5 })
  try {
    await sql`select pg_notify(${STOREFRONT_CACHE_CHANNEL}, ${STOREFRONT_START_PAYLOAD})`
  } finally {
    await sql.end({ timeout: 1 })
  }
}

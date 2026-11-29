/** SOURCE OF TRUTH: Social posting tables — WHAT: connected Instagram / Facebook accounts (token encrypted), posts, one target row per account, and the auto-post automations / WHY: each network publishes and fails on its own, and a product is never auto-posted twice */
import { newId, product, store } from '@commerce/db'
import { sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Tables owned by the Social posting app. They live in the platform's single migration chain
 * (packages/db/drizzle, 0274 and 0275) and carry `store_id`, so `apply_store_rls()` isolates them like
 * core tables. Store-wide switches live in `store.apps.settings.social` (./settings).
 */

const at = (name: string) => timestamp(name, { withTimezone: true })

/**
 * Every network the app knows. Instagram and Facebook publish today; X and YouTube are defined
 * so accounts, posts and automations can name them, and their connectors say "not connected
 * yet" until they are built (./connectors).
 */
export const SOCIAL_NETWORKS = ['instagram', 'facebook', 'x', 'youtube'] as const
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number]

export const SOCIAL_ACCOUNT_STATUSES = ['connected', 'needs_reconnect', 'error'] as const
/** How an account was connected. */
export const SOCIAL_LOGINS = [
  'facebook_business',
  'instagram_login',
  'x_oauth',
  'google_oauth',
  /** X without API keys: the merchant taps Post on X from a filled link (./x-intent). */
  'x_assisted',
] as const
export type SocialLogin = (typeof SOCIAL_LOGINS)[number]

export type SocialAccountStatus = (typeof SOCIAL_ACCOUNT_STATUSES)[number]

export const SOCIAL_POST_STATUSES = [
  'draft',
  'needs_approval',
  'scheduled',
  'publishing',
  'published',
  'partly_failed',
  'failed',
  'cancelled',
] as const
export type SocialPostStatus = (typeof SOCIAL_POST_STATUSES)[number]

export const SOCIAL_TARGET_STATUSES = [
  'scheduled',
  'publishing',
  /** Its time came on X without API keys: waits for the merchant to tap Post on X. */
  'ready_manual',
  'published',
  'failed',
  'skipped',
  'cancelled',
] as const
export type SocialTargetStatus = (typeof SOCIAL_TARGET_STATUSES)[number]

/** Instagram wants 4:5 or 1:1; we always send our own JPEG in one of these. */
export type SocialCrop = 'portrait' | 'square'

/**
 * One picture or video of a post, in order. A picture gets its JPEG copy from the
 * `prepareImage` job; a video is sent as uploaded (YouTube needs one; Instagram Reels later).
 * Rows saved before videos existed have no `kind`: they are pictures.
 */
export type SocialMedia = {
  mediaId: string
  kind?: 'image' | 'video' | undefined
  crop: SocialCrop
  jpegKey?: string | undefined
  jpegUrl?: string | undefined
}

/**
 * One Instagram professional account or Facebook Page the store connected. `token_enc` is an
 * `encryptSecret` blob (the Page token: Instagram publishes through its Page's token too) and
 * never leaves the server. `page_id` is the Page itself, or the Page an Instagram account is
 * linked to.
 */
export const socialAccount = pgTable(
  'social_account',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    network: text('network', { enum: SOCIAL_NETWORKS }).notNull(),
    /** How it was connected: Facebook Login for Business now, Instagram Login later. */
    login: text('login', { enum: SOCIAL_LOGINS }).notNull().default('facebook_business'),
    /** Instagram user id, Facebook Page id, X user id or YouTube channel id. */
    externalId: text('external_id').notNull(),
    pageId: text('page_id'),
    name: text('name').notNull().default(''),
    username: text('username'),
    avatarUrl: text('avatar_url'),
    tokenEnc: text('token_enc').notNull(),
    /** Null: the token does not expire (a business integration system user token). */
    tokenExpiresAt: at('token_expires_at'),
    status: text('status', { enum: SOCIAL_ACCOUNT_STATUSES }).notNull().default('connected'),
    /** What went wrong, in plain words, while `status` is not `connected`. */
    statusMessage: text('status_message'),
    /** The Facebook user who connected it, for Meta's deauthorize and data deletion callbacks. */
    metaUserId: text('meta_user_id'),
    connectedBy: text('connected_by'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('social_account_store_network_external').on(t.storeId, t.network, t.externalId),
    index('social_account_meta_user').on(t.metaUserId),
  ],
)

/**
 * An auto-post rule: post each new product, or a routine that posts from the catalogue on set
 * days. The MVP has at most one of each kind per store; the table allows more later.
 */
export const socialAutomation = pgTable(
  'social_automation',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    kind: text('kind', { enum: ['new_product', 'routine'] }).notNull(),
    enabled: boolean('enabled').notNull().default(false),
    accountIds: uuid('account_ids').array().notNull().default([]),
    /** Networks the merchant chose; with no accounts picked, every connected account of these. */
    networks: text('networks', { enum: SOCIAL_NETWORKS }).array().notNull().default([]),
    approveFirst: boolean('approve_first').notNull().default(false),
    delayMinutes: integer('delay_minutes').notNull().default(30),
    /** Days of the week the routine posts on, 0 = Sunday. */
    days: smallint('days').array().notNull().default([]),
    /** The time window posts go out in, `HH:MM` in the store's time zone. */
    windowFrom: text('window_from').notNull().default('11:00'),
    windowTo: text('window_to').notNull().default('21:00'),
    productSource: text('product_source', { enum: ['newest', 'collection', 'random'] })
      .notNull()
      .default('newest'),
    collectionId: uuid('collection_id'),
    skipSoldOut: boolean('skip_sold_out').notNull().default(true),
    noRepeatDays: integer('no_repeat_days').notNull().default(30),
    postsPerDay: integer('posts_per_day').notNull().default(1),
    /** AI or template, tone, emoji, hashtag count, include price, call to action (./caption-template). */
    captionStyle: jsonb('caption_style').notNull().default({}),
    nextRunAt: at('next_run_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('social_automation_store_kind').on(t.storeId, t.kind),
    index('social_automation_due').on(t.kind, t.enabled, t.nextRunAt),
  ],
)

/** A post: one caption and set of pictures, sent to one or more accounts (its targets). */
export const socialPost = pgTable(
  'social_post',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    productId: uuid('product_id').references(() => product.id, { onDelete: 'set null' }),
    source: text('source', { enum: ['manual', 'new_product', 'routine'] })
      .notNull()
      .default('manual'),
    automationId: uuid('automation_id').references(() => socialAutomation.id, {
      onDelete: 'set null',
    }),
    caption: text('caption').notNull().default(''),
    hashtags: text('hashtags').array().notNull().default([]),
    media: jsonb('media').$type<SocialMedia[]>().notNull().default([]),
    /** The product link with UTM tags (Facebook only: Instagram links are not clickable). */
    linkUrl: text('link_url'),
    scheduledAt: at('scheduled_at'),
    status: text('status', { enum: SOCIAL_POST_STATUSES }).notNull().default('draft'),
    aiWritten: boolean('ai_written').notNull().default(false),
    createdBy: text('created_by'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('social_post_store_status').on(t.storeId, t.status, t.scheduledAt),
    index('social_post_store_product').on(t.storeId, t.productId, t.createdAt),
    // A product is auto-posted once per automation, however often its event is delivered.
    uniqueIndex('social_post_auto_once')
      .on(t.storeId, t.automationId, t.productId)
      .where(sql`source = 'new_product'`),
  ],
)

/**
 * One account a post goes to. The publish job works per target, so one network failing does
 * not block the others. `due_at` is when it should go out: the post's time, or later when a
 * retry, Instagram's daily limit or Meta's rate limit moved it. `container_id` is Instagram's
 * media container, kept so a retry reuses it.
 */
export const socialPostTarget = pgTable(
  'social_post_target',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    postId: uuid('post_id')
      .notNull()
      .references(() => socialPost.id, { onDelete: 'cascade' }),
    /** Null once the account was disconnected; the row stays as the post's history. */
    accountId: uuid('account_id').references(() => socialAccount.id, { onDelete: 'set null' }),
    captionOverride: text('caption_override'),
    status: text('status', { enum: SOCIAL_TARGET_STATUSES }).notNull().default('scheduled'),
    dueAt: at('due_at'),
    containerId: text('container_id'),
    remoteId: text('remote_id'),
    permalink: text('permalink'),
    attempts: integer('attempts').notNull().default(0),
    errorCode: text('error_code'),
    /** What happened, in plain words ("Sold out, not posted"). */
    errorMessage: text('error_message'),
    publishedAt: at('published_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('social_post_target_post_account').on(t.postId, t.accountId),
    index('social_post_target_due').on(t.storeId, t.status, t.dueAt),
    index('social_post_target_account_published').on(t.accountId, t.publishedAt),
  ],
)

export type SocialAccountRow = typeof socialAccount.$inferSelect
export type SocialPostRow = typeof socialPost.$inferSelect
export type SocialPostTargetRow = typeof socialPostTarget.$inferSelect
export type SocialAutomationRow = typeof socialAutomation.$inferSelect

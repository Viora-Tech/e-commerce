import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { newId, store } from './schema'

/*
 * Sales channels › Facebook › Ads results (0325): the merchant's Meta ad account read with
 * `ads_read` only, and a daily copy of its numbers so the pages never wait on Meta. Nothing here
 * is ever written back to Meta: Koomerce reads spend and clicks, it never changes ads or budgets.
 */

const at = (name: string) => timestamp(name, { withTimezone: true })

const ACCOUNT_STATUSES = ['pick_account', 'connected', 'error', 'expired'] as const
export type MetaAdsAccountStatus = (typeof ACCOUNT_STATUSES)[number]

/** An ad account the merchant may pick after allowing `ads_read` (Meta's `/me/adaccounts`). */
export type MetaAdAccountChoice = { id: string; name: string; currency: string; timezone: string }

/** One store's Meta ad account connection: its token (encrypted like `channel_connection`'s). */
export const metaAdsAccount = pgTable(
  'meta_ads_account',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    /** Encrypted with SETTINGS_SECRET (`encryptSecret`), never shown, logged or sent anywhere. */
    accessToken: text('access_token').notNull(),
    /** A user token lapses after about 60 days; a system user token never (null). */
    expiresAt: at('expires_at'),
    /** `act_<id>`, null until the merchant picks one of `choices`. */
    adAccountId: text('ad_account_id'),
    adAccountName: text('ad_account_name'),
    /** The ad account's currency (spend arrives in it) and time zone (Meta's day buckets). */
    currency: text('currency'),
    timezone: text('timezone'),
    choices: jsonb('choices').$type<MetaAdAccountChoice[]>().notNull().default([]),
    status: text('status').$type<MetaAdsAccountStatus>().notNull().default('pick_account'),
    lastSyncAt: at('last_sync_at'),
    /** Meta's own words when the last sync failed; null after a good one. */
    lastSyncError: text('last_sync_error'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('meta_ads_account_store').on(t.storeId),
    check(
      'meta_ads_account_status_check',
      sql`${t.status} in ('pick_account','connected','error','expired')`,
    ),
  ],
)

/**
 * One ad's numbers for one day in the ad account's time zone (India for Indian shops), as
 * Meta's Insights API gave them at `level=ad`. Campaign and ad set figures are sums of these.
 */
export const metaAdsInsight = pgTable(
  'meta_ads_insight',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    day: date('day', { mode: 'string' }).notNull(),
    campaignId: text('campaign_id').notNull(),
    campaignName: text('campaign_name').notNull().default(''),
    adsetId: text('adset_id').notNull(),
    adsetName: text('adset_name').notNull().default(''),
    adId: text('ad_id').notNull(),
    adName: text('ad_name').notNull().default(''),
    /** What Meta billed, before its 18% GST, in the account currency's minor unit (paise). */
    spendMinor: bigint('spend_minor', { mode: 'number' }).notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
    linkClicks: integer('link_clicks').notNull().default(0),
    /** Purchases Meta counted for the ad (7-day click), shown beside the orders we found. */
    metaPurchases: integer('meta_purchases').notNull().default(0),
    syncedAt: at('synced_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('meta_ads_insight_ad_day').on(t.storeId, t.adId, t.day),
    index('meta_ads_insight_store_day').on(t.storeId, t.day),
  ],
)

/** A campaign's settings as Meta last reported them: status, daily budget and goal. */
export const metaAdsCampaign = pgTable(
  'meta_ads_campaign',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    campaignId: text('campaign_id').notNull(),
    name: text('name').notNull().default(''),
    /** Meta's `effective_status`: ACTIVE, PAUSED, CAMPAIGN_PAUSED, ... */
    status: text('status').notNull().default(''),
    /** Null when the budget sits on the ad sets (no campaign budget). */
    dailyBudgetMinor: bigint('daily_budget_minor', { mode: 'number' }),
    objective: text('objective'),
    startedAt: at('started_at'),
    syncedAt: at('synced_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('meta_ads_campaign_store_campaign').on(t.storeId, t.campaignId)],
)

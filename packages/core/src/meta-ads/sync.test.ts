/** SOURCE OF TRUTH: Ads results end to end — WHAT: Facebook callback saves an encrypted token, the sync copies Meta's rows (fetch mocked), the report matches them with ad-click orders / WHY: no real Meta call, and a token never lands in plain text */
import {
  createDb,
  metaAdsAccount,
  metaAdsInsight,
  order,
  type StoreTx,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  completeMetaAdsConnect,
  type MetaAdsDeps,
  signMetaAdsState,
  verifyMetaAdsState,
} from './connect'
import { loadAdsPageState, loadAdsReport, loadCampaignDetail } from './report'
import { syncMetaAds } from './sync'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const db = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await db.$client.end()
})

const SECRET = 'test-secret-test-secret-test-secret'
const TOKEN = 'EAAG-very-secret-token'
const NOW = new Date('2026-12-22T12:00:00.000Z')

/** A pretend Graph API: answers by path, records every call. */
function meta(insights: unknown[]) {
  const calls: { url: string; method: string }[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    const json = url.includes('/oauth/access_token')
      ? { access_token: TOKEN, expires_in: 5_184_000 }
      : url.includes('/me/adaccounts')
        ? {
            data: [
              { id: 'act_9', name: 'Waimers Ads', currency: 'INR', timezone_name: 'Asia/Kolkata' },
            ],
          }
        : url.includes('/insights')
          ? { data: insights }
          : url.includes('/campaigns')
            ? {
                data: [
                  {
                    id: 'c1',
                    name: 'Retargeting · Claw video',
                    effective_status: 'ACTIVE',
                    daily_budget: '30000',
                  },
                ],
              }
            : {}
    return new Response(JSON.stringify(json), { status: 200 })
  }) as typeof fetch
  return { impl, calls }
}

const deps = (impl: typeof fetch): MetaAdsDeps => ({
  fetch: impl,
  secret: SECRET,
  adminUrl: 'https://admin.test',
  app: { appId: '1', appSecret: 'app-secret', loginConfigId: null },
})

const adDay = (day: string, spend: string, adId = 'a1') => ({
  date_start: day,
  campaign_id: 'c1',
  campaign_name: 'Retargeting · Claw video',
  adset_id: 's1',
  adset_name: 'Visited 30 days',
  ad_id: adId,
  ad_name: `Claw ${adId}`,
  spend,
  clicks: '50',
  inline_link_clicks: '40',
  actions: [{ action_type: 'omni_purchase', '7d_click': '2' }],
})

async function seedStore() {
  const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'Waimers' }).returning()
  return s?.id as string
}

describe('Ads results connect, sync and report', () => {
  it('a state from another store or the catalog connect is refused', () => {
    const s = signMetaAdsState('store-1', SECRET, NOW)
    expect(verifyMetaAdsState(s, SECRET, NOW)).toEqual({ storeId: 'store-1' })
    expect(verifyMetaAdsState(s, 'other-secret-other-secret-other', NOW)).toBeNull()
    expect(verifyMetaAdsState(s.replace('ads.', ''), SECRET, NOW)).toBeNull()
    expect(verifyMetaAdsState(s, SECRET, new Date(NOW.getTime() + 31 * 60_000))).toBeNull()
  })

  it('saves the token encrypted, syncs Meta read-only and matches ad-click orders', async () => {
    const storeId = await seedStore()
    const fake = meta([adDay('2026-12-20', '1000.00'), adDay('2026-12-21', '500.00', 'a2')])
    const r = await completeMetaAdsConnect(
      db,
      { code: 'CODE', state: signMetaAdsState(storeId, SECRET, NOW) },
      deps(fake.impl),
      NOW,
    )
    expect(r).toEqual({ storeId, picked: true })
    const [saved] = await owner
      .select()
      .from(metaAdsAccount)
      .where(eq(metaAdsAccount.storeId, storeId))
    expect(saved?.accessToken).not.toContain(TOKEN)
    expect(saved?.adAccountId).toBe('act_9')

    const synced = await syncMetaAds(db, storeId, deps(fake.impl), NOW)
    expect(synced).toMatchObject({ state: 'synced', rows: 2, campaigns: 1, until: '2026-12-22' })
    // The first sync reads 90 days; nothing but GETs after the token swap.
    expect(fake.calls.filter((c) => c.method !== 'GET')).toEqual([])

    const click = (campaign: string, at: string) => ({
      at: NOW.toISOString(),
      adClick: { channel: 'paid_social' as const, campaign, at },
    })
    await owner.insert(order).values([
      {
        storeId,
        number: 1,
        subtotalPaise: 8_999_00,
        totalPaise: 8_999_00,
        paymentStatus: 'paid',
        checkoutPaidAt: new Date('2026-12-20T08:00:00Z'),
        placedAt: new Date('2026-12-20T08:00:00Z'),
        attribution: {
          channel: 'paid_social',
          ...click('Retargeting · Claw video', '2026-12-20T06:00:00Z'),
        },
      },
      {
        storeId,
        number: 2,
        subtotalPaise: 6_499_00,
        totalPaise: 6_499_00,
        paymentMethod: 'cod',
        placedAt: new Date('2026-12-21T08:00:00Z'),
        attribution: { channel: 'paid_social', ...click('c1', '2026-12-21T07:00:00Z') },
      },
      {
        storeId,
        number: 3,
        subtotalPaise: 4_999_00,
        totalPaise: 4_999_00,
        status: 'cancelled',
        placedAt: new Date('2026-12-21T09:00:00Z'),
        attribution: { channel: 'paid_social', ...click('c1', '2026-12-21T07:00:00Z') },
      },
      // No kept click (no yes on the consent banner): the order's own last visit was the ad.
      {
        storeId,
        number: 4,
        subtotalPaise: 3_999_00,
        totalPaise: 3_999_00,
        paymentStatus: 'paid',
        checkoutPaidAt: new Date('2026-12-21T11:00:00Z'),
        placedAt: new Date('2026-12-21T11:00:00Z'),
        attribution: {
          channel: 'paid_social',
          source: 'ig',
          campaign: 'c1',
          at: '2026-12-21T10:30:00Z',
        },
      },
      // A paid social visit that is not Meta's never counts.
      {
        storeId,
        number: 5,
        subtotalPaise: 2_999_00,
        totalPaise: 2_999_00,
        paymentStatus: 'paid',
        checkoutPaidAt: new Date('2026-12-21T12:00:00Z'),
        placedAt: new Date('2026-12-21T12:00:00Z'),
        attribution: { channel: 'paid_social', source: 'linkedin', campaign: 'c1', at: NOW.toISOString() },
      },
      // A kept Google ad click wins over a Meta last visit.
      {
        storeId,
        number: 6,
        subtotalPaise: 1_999_00,
        totalPaise: 1_999_00,
        paymentStatus: 'paid',
        checkoutPaidAt: new Date('2026-12-21T13:00:00Z'),
        placedAt: new Date('2026-12-21T13:00:00Z'),
        attribution: {
          channel: 'paid_social',
          source: 'ig',
          campaign: 'c1',
          at: '2026-12-21T12:30:00Z',
          adClick: { channel: 'paid_search', source: 'google', at: '2026-12-21T12:00:00Z' },
        },
      },
    ])

    const ctx = <T>(fn: (tx: StoreTx) => Promise<T>) => withStore(db, storeId, fn)
    const report = await ctx((tx) =>
      loadAdsReport({ tx, storeId }, { from: '2026-12-16', to: '2026-12-22' }, NOW),
    )
    expect(report.totals).toMatchObject({
      spendPaise: 1_500_00,
      spendWithGstPaise: 1_770_00,
      orders: 2,
      salesPaise: 8_999_00 + 3_999_00,
      pendingOrders: 1,
      metaPurchases: 4,
    })
    expect(report.leftOut.cancelled).toBe(1)
    expect(report.campaigns[0]).toMatchObject({
      id: 'c1',
      status: 'ACTIVE',
      dailyBudgetPaise: 300_00,
    })

    const detail = await ctx((tx) =>
      loadCampaignDetail({ tx, storeId }, 'c1', { from: '2026-12-16', to: '2026-12-22' }, NOW),
    )
    expect(detail?.adsets.map((s) => s.name)).toEqual(['Visited 30 days'])
    expect(detail?.ads.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(detail?.orders.map((o) => [o.number, o.state])).toEqual([
      [4, 'sale'],
      [3, 'excluded'],
      [2, 'pending'],
      [1, 'sale'],
    ])

    const state = await ctx((tx) =>
      loadAdsPageState({ tx, storeId }, { readOn: true, askedOn: null }),
    )
    expect(state).toMatchObject({ kind: 'ready', account: { name: 'Waimers Ads' } })
    expect(
      await ctx((tx) =>
        loadAdsPageState({ tx, storeId }, { readOn: false, askedOn: '2026-12-23' }),
      ),
    ).toEqual({ kind: 'waiting', askedOn: '2026-12-23' })
  })

  it('a re-sync replaces the days it read, never doubling them', async () => {
    const storeId = await seedStore()
    const fake = meta([adDay('2026-12-20', '100.00')])
    await completeMetaAdsConnect(
      db,
      { code: 'C', state: signMetaAdsState(storeId, SECRET, NOW) },
      deps(fake.impl),
      NOW,
    )
    await syncMetaAds(db, storeId, deps(fake.impl), NOW)
    await syncMetaAds(db, storeId, deps(fake.impl), NOW)
    const rows = await owner
      .select()
      .from(metaAdsInsight)
      .where(eq(metaAdsInsight.storeId, storeId))
    expect(rows).toHaveLength(1)
  })

  it('marks the account expired when Meta refuses the token', async () => {
    const storeId = await seedStore()
    const ok = meta([])
    await completeMetaAdsConnect(
      db,
      { code: 'C', state: signMetaAdsState(storeId, SECRET, NOW) },
      deps(ok.impl),
      NOW,
    )
    const refused = (async () =>
      new Response(JSON.stringify({ error: { code: 190, message: 'Token expired' } }), {
        status: 400,
      })) as unknown as typeof fetch
    expect(await syncMetaAds(db, storeId, deps(refused), NOW)).toMatchObject({ state: 'expired' })
    const [a] = await owner.select().from(metaAdsAccount).where(eq(metaAdsAccount.storeId, storeId))
    expect(a?.status).toBe('expired')
  })
})

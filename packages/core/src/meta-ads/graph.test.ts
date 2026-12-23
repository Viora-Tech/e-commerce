import { describe, expect, it } from 'vitest'
import {
  fetchCampaigns,
  fetchInsights,
  listAdAccounts,
  mapCampaign,
  mapInsight,
  purchasesOf,
} from './graph'

const app = { appId: '1', appSecret: 'secret', loginConfigId: null }

/** A `fetch` that answers from a list and records every URL; Meta is never reached. */
function fakeFetch(answers: unknown[]) {
  const calls: { url: string; method: string }[] = []
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    const body = answers.shift() ?? { data: [] }
    return new Response(JSON.stringify(body), { status: 200 })
  }) as typeof fetch
  return { impl, calls }
}

describe('insights mapping', () => {
  it('maps one ad-day row to ours: spend in paise, counts as numbers', () => {
    expect(
      mapInsight({
        date_start: '2026-12-20',
        campaign_id: '120001',
        campaign_name: 'Retargeting · Claw video',
        adset_id: '230001',
        adset_name: 'Visited 30 days',
        ad_id: '340001',
        ad_name: 'Claw 15 s video',
        spend: '312.47',
        clicks: '41',
        inline_link_clicks: '30',
        actions: [
          { action_type: 'link_click', value: '30' },
          { action_type: 'omni_purchase', value: '3', '7d_click': '2' },
          { action_type: 'offsite_conversion.fb_pixel_purchase', value: '2', '7d_click': '2' },
        ],
      }),
    ).toEqual({
      day: '2026-12-20',
      campaignId: '120001',
      campaignName: 'Retargeting · Claw video',
      adsetId: '230001',
      adsetName: 'Visited 30 days',
      adId: '340001',
      adName: 'Claw 15 s video',
      spendMinor: 31_247,
      clicks: 41,
      linkClicks: 30,
      metaPurchases: 2,
    })
  })

  it('reads purchases once (omni first) and from the 7-day click window', () => {
    expect(purchasesOf(undefined)).toBe(0)
    expect(purchasesOf([{ action_type: 'purchase', value: '4' }])).toBe(4)
    expect(
      purchasesOf([
        { action_type: 'offsite_conversion.fb_pixel_purchase', '7d_click': '5' },
        { action_type: 'omni_purchase', '7d_click': '6' },
      ]),
    ).toBe(6)
  })

  it('skips a row with no ad or date, and reads missing numbers as 0', () => {
    expect(mapInsight({ date_start: '2026-12-20' })).toBeNull()
    expect(mapInsight({ ad_id: '1', date_start: '2026-12-20', spend: 'abc' })?.spendMinor).toBe(0)
  })

  it('maps a campaign: budget already in paise, ACTIVE / PAUSED as Meta says', () => {
    expect(
      mapCampaign({
        id: '120001',
        name: 'Retargeting',
        effective_status: 'ACTIVE',
        daily_budget: '30000',
        objective: 'OUTCOME_SALES',
        start_time: '2026-12-10T10:00:00+0530',
      }),
    ).toMatchObject({ campaignId: '120001', status: 'ACTIVE', dailyBudgetMinor: 30_000 })
    expect(mapCampaign({ id: '9' })?.dailyBudgetMinor).toBeNull()
  })
})

describe('Meta reads (fetch mocked)', () => {
  it('asks for daily ad-level insights, 7-day click only, and follows pages', async () => {
    const { impl, calls } = fakeFetch([
      {
        data: [{ ad_id: 'a1', date_start: '2026-12-01', spend: '10' }],
        paging: { cursors: { after: 'CUR' }, next: 'https://graph.facebook.com/next' },
      },
      { data: [{ ad_id: 'a2', date_start: '2026-12-02', spend: '5.5' }], paging: {} },
    ])
    const rows = await fetchInsights(impl, app, 'tok', 'act_42', {
      since: '2026-12-01',
      until: '2026-12-07',
    })
    expect(rows.map((r) => [r.adId, r.spendMinor])).toEqual([
      ['a1', 1000],
      ['a2', 550],
    ])
    expect(calls).toHaveLength(2)
    const first = new URL(calls[0]?.url ?? '')
    expect(first.pathname).toMatch(/\/v\d+\.0\/act_42\/insights$/)
    expect(first.searchParams.get('level')).toBe('ad')
    expect(first.searchParams.get('time_increment')).toBe('1')
    expect(first.searchParams.get('action_attribution_windows')).toBe('["7d_click"]')
    expect(JSON.parse(first.searchParams.get('time_range') ?? '{}')).toEqual({
      since: '2026-12-01',
      until: '2026-12-07',
    })
    expect(first.searchParams.get('appsecret_proof')).toBeTruthy()
    expect(new URL(calls[1]?.url ?? '').searchParams.get('after')).toBe('CUR')
  })

  it('only ever reads: every call is a GET', async () => {
    const { impl, calls } = fakeFetch([
      {
        data: [
          { id: 'act_1', name: 'Waimers Ads', currency: 'INR', timezone_name: 'Asia/Kolkata' },
        ],
      },
      { data: [{ id: 'c1', name: 'TOFU', effective_status: 'PAUSED' }] },
    ])
    const accounts = await listAdAccounts(impl, app, 'tok')
    const campaigns = await fetchCampaigns(impl, app, 'tok', 'act_1')
    expect(accounts).toEqual([
      { id: 'act_1', name: 'Waimers Ads', currency: 'INR', timezone: 'Asia/Kolkata' },
    ])
    expect(campaigns[0]).toMatchObject({ campaignId: 'c1', status: 'PAUSED' })
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('reports a refused token as an auth error (the merchant reconnects)', async () => {
    const impl = (async () =>
      new Response(JSON.stringify({ error: { code: 190, message: 'Session expired' } }), {
        status: 400,
      })) as unknown as typeof fetch
    await expect(listAdAccounts(impl, app, 'tok')).rejects.toMatchObject({ kind: 'auth' })
  })
})

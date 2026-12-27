/**
 * What the Growth pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/growth/**), as React-free query options.
 */
import { TRAFFIC_FILTERS, type TrafficFilter } from '@commerce/core/marketing'
import { parseRange } from '@/lib/analytics-range'
import { api } from '@/lib/api-client'
import { automationRoutes } from '@/lib/automation-routes'
import type { SearchParams } from '@/lib/list-query'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A well-formed record id (anything else is a 404 without asking the API). */
export const isUuid = (id: string) => UUID.test(id)

/** `?traffic=`, Shopify's default (Marketing traffic) when missing or unknown. */
function parseTraffic(value: SearchParams[string]): TrafficFilter {
  const v = Array.isArray(value) ? value[0] : value
  return (TRAFFIC_FILTERS as readonly string[]).includes(v ?? '')
    ? (v as TrafficFilter)
    : 'marketing'
}

/** Growth overview: the marketing numbers for the range, recommendations, campaigns, Autopilot, search. */
export function growthOverviewQuery(search: SearchParams) {
  const range = parseRange(search)
  return {
    queryKey: queryKeys.growth.overview(range),
    queryFn: async () => {
      const [overview, recommendations, campaigns, autopilot, searchSummary] = await Promise.all([
        api.marketing.overview({ range }),
        api.marketing.recommendations(undefined),
        api.marketing.campaignPerformance(undefined),
        api.marketing.autopilot.get(undefined),
        api.marketing.searchSummary(undefined),
      ])
      return { range, overview, recommendations, campaigns, autopilot, search: searchSummary }
    },
  }
}

/** Attribution for the range, traffic filter and view in the address. */
export function attributionQuery(search: SearchParams) {
  const range = parseRange(search)
  const traffic = parseTraffic(search.traffic)
  const view: 'path' | 'performance' = search.view === 'path' ? 'path' : 'performance'
  return {
    queryKey: queryKeys.growth.attribution({ range, traffic }),
    queryFn: async () => {
      const overview = await api.marketing.overview({ range, traffic })
      return { range, traffic, view, overview }
    },
  }
}

/** Growth's automations, or where they live now (the Automations app, once cut over). */
export function automationsQuery() {
  return {
    queryKey: queryKeys.growth.automations,
    queryFn: async () => {
      // Cut over to the Automations engine: Growth's automations live in the app (Marketing filter).
      if ((await api.marketing.automations.mode(undefined)) === 'engine') {
        return { redirect: automationRoutes.workflows('growth'), automations: [] }
      }
      return { redirect: null, automations: await api.marketing.automations.list(undefined) }
    },
  }
}

/** One automation with the store's name and address for its previews; null when missing. */
export function automationQuery(id: string) {
  return {
    queryKey: queryKeys.growth.automation(id),
    queryFn: async () => {
      // Cut over to the Automations engine: the workflow keeps its id and opens in the app's editor.
      if ((await api.marketing.automations.mode(undefined)) === 'engine') {
        return { redirect: automationRoutes.workflow(id), automation: null, setup: null }
      }
      const [automation, setup] = await Promise.all([
        api.marketing.automations.get({ id }),
        api.marketing.setup(undefined),
      ])
      return { redirect: null, automation, setup }
    },
  }
}

/** Autopilot: its settings and proposals. */
export function autopilotQuery() {
  return {
    queryKey: queryKeys.growth.autopilot,
    queryFn: () => api.marketing.autopilot.get(undefined),
  }
}

/** The Campaigns tab: every campaign and how they did. */
export function campaignsQuery() {
  return {
    queryKey: queryKeys.growth.campaigns,
    queryFn: async () => {
      const [campaigns, performance] = await Promise.all([
        api.marketing.campaigns.list({}),
        api.marketing.campaignPerformance(undefined),
      ])
      return { campaigns, performance }
    },
  }
}

/** What the campaign editor needs: segments, the store's name and address, the member's email. */
export function campaignSetupQuery() {
  return {
    queryKey: queryKeys.growth.campaignSetup,
    queryFn: async () => {
      const [setup, me] = await Promise.all([api.marketing.setup(undefined), api.me(undefined)])
      return { setup, merchantEmail: me?.user.email ?? '' }
    },
  }
}

/** One campaign; null when missing. */
export function campaignQuery(id: string) {
  return {
    queryKey: queryKeys.growth.campaign(id),
    queryFn: async () => (await api.marketing.campaigns.get({ id }).catch(orGone)) ?? null,
  }
}

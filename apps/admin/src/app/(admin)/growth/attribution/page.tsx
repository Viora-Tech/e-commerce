import { TRAFFIC_FILTERS, type TrafficFilter } from '@commerce/core/marketing'
import type { Metadata } from 'next'
import AttributionPage from '@/components/growth/attribution-page'
import { parseRange } from '@/lib/analytics-range'
import { appRouter, call, serverContext } from '@/lib/api'
import type { SearchParams } from '@/lib/list-query'

export const metadata: Metadata = { title: 'Attribution' }

type Props = { searchParams: Promise<SearchParams> }

/** `?traffic=`, Shopify's default (Marketing traffic) when missing or unknown. */
function parseTraffic(value: SearchParams[string]): TrafficFilter {
  const v = Array.isArray(value) ? value[0] : value
  return (TRAFFIC_FILTERS as readonly string[]).includes(v ?? '')
    ? (v as TrafficFilter)
    : 'marketing'
}

export default async function Page({ searchParams }: Props) {
  const sp = await searchParams
  const range = parseRange(sp)
  const traffic = parseTraffic(sp.traffic)
  const context = await serverContext()
  const overview = await call(appRouter.marketing.overview, { range, traffic }, { context })
  return (
    <AttributionPage
      initialRange={range}
      initial={overview}
      initialTraffic={traffic}
      initialView={sp.view === 'path' ? 'path' : 'performance'}
    />
  )
}

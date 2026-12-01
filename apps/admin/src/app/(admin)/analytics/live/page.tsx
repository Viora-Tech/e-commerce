import type { Metadata } from 'next'
import LiveView from '@/components/analytics/live-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { istToday } from '@/lib/home-range'

export const metadata: Metadata = { title: 'Live view' }

export default async function Page() {
  const context = await serverContext()
  const day = istToday()
  const [live, globe, overview, metrics] = await Promise.all([
    call(appRouter.analytics.live, undefined, { context }),
    call(appRouter.dashboard.summary, undefined, { context }),
    call(appRouter.analytics.overview, { range: { key: 'today' } }, { context }),
    call(appRouter.dashboard.analytics, { from: day, to: day, compare: 'none' }, { context }),
  ])
  return <LiveView initial={live} globe={globe} today={{ overview, metrics }} />
}

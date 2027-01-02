import { RUST_HANDBACK_PERIODS, RUST_HANDBACK_SERVICES } from '@commerce/core/platform'
import PlatformHandbacksView from '@/components/platform/platform-handbacks-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'
import { oneOf } from '@/lib/platform-params'

type HandbacksPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** Platform console → Rust hand-backs: what Rust handed to Next, busiest first (staff only). */
export default async function PlatformHandbacksPage({ searchParams }: HandbacksPageProps) {
  const sp = await searchParams
  const period = oneOf(sp.days, RUST_HANDBACK_PERIODS) ?? '30'
  const service = oneOf(sp.service, RUST_HANDBACK_SERVICES)
  const options = await platformCallOptions()
  const [list, shadow] = await Promise.all([
    call(appRouter.platform.rustHandbacks, { days: Number(period), service }, options),
    call(appRouter.platform.checkoutShadow, undefined, options),
  ])
  return (
    <PlatformHandbacksView
      list={list}
      shadow={shadow}
      copy={await getCopy(platformContent)}
      period={period}
      service={service}
    />
  )
}

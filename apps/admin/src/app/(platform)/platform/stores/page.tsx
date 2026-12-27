import { PLATFORM_STORE_STATES } from '@commerce/core/platform'
import PlatformStoresView from '@/components/platform/platform-stores-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'
import { oneOf, pageParam, textParam } from '@/lib/platform-params'

type StoresPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** Platform console → Stores: every store on the platform, searchable (staff only). */
export default async function PlatformStoresPage({ searchParams }: StoresPageProps) {
  const sp = await searchParams
  const q = textParam(sp.q)
  const state = oneOf(sp.state, PLATFORM_STORE_STATES)
  const list = await call(
    appRouter.platform.stores.list,
    { search: q, state, page: pageParam(sp.page) },
    await platformCallOptions(),
  )
  return (
    <PlatformStoresView list={list} copy={await getCopy(platformContent)} q={q} state={state} />
  )
}

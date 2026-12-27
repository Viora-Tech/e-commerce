import { notFound } from 'next/navigation'
import PlatformStoreView from '@/components/platform/platform-store-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'
import { uuidParam } from '@/lib/platform-params'

type StorePageProps = { params: Promise<{ id: string }> }

/** Platform console → one store: plan, domains, staff, apps, integrations and errors (staff only). */
export default async function PlatformStorePage({ params }: StorePageProps) {
  const id = uuidParam((await params).id)
  const options = await platformCallOptions()
  if (!id) notFound()
  const d = await call(appRouter.platform.stores.get, { id }, options).catch(() => null)
  if (!d) notFound()
  return <PlatformStoreView detail={d} copy={await getCopy(platformContent)} />
}

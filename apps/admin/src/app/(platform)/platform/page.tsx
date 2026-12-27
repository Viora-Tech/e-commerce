import PlatformOverviewView from '@/components/platform/platform-overview-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'

/** Platform console → Overview: the whole platform at a glance (staff only). */
export default async function PlatformOverviewPage() {
  const overview = await call(appRouter.platform.overview, undefined, await platformCallOptions())
  return <PlatformOverviewView overview={overview} copy={await getCopy(platformContent)} />
}

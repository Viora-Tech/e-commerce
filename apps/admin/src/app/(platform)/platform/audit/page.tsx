import { PLATFORM_AUDIT_SOURCES } from '@commerce/core/platform'
import PlatformAuditView from '@/components/platform/platform-audit-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'
import { dayParam, oneOf, pageParam, textParam, uuidParam } from '@/lib/platform-params'

type AuditPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** Platform console → Audit log: console reads and store events, by store, actor and date (staff only). */
export default async function PlatformAuditPage({ searchParams }: AuditPageProps) {
  const sp = await searchParams
  const source = oneOf(sp.source, PLATFORM_AUDIT_SOURCES) ?? 'console'
  const store = uuidParam(sp.store)
  const actor = textParam(sp.actor)
  const list = await call(
    appRouter.platform.audit.list,
    {
      source,
      storeId: store,
      actor,
      from: dayParam(sp.from),
      to: dayParam(sp.to, 1),
      page: pageParam(sp.page),
    },
    await platformCallOptions(),
  )
  return (
    <PlatformAuditView
      list={list}
      copy={await getCopy(platformContent)}
      source={source}
      filters={{ store, actor, from: textParam(sp.from), to: textParam(sp.to) }}
    />
  )
}

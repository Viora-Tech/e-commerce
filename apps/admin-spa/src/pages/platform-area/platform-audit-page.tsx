import { platformAuditQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLoaderDeps } from '@tanstack/react-router'
import PlatformAuditView from '@/components/platform/platform-audit-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'

/** Platform console → Audit log: the Next page's view, unchanged, for the address's filters. */
export default function PlatformAuditPage() {
  // Hooks
  const copy = useCopy(platformContent)
  const f = useLoaderDeps({ from: '/platform/audit/' })
  const { data } = useSuspenseQuery(platformAuditQuery(f))

  // Render logic
  return (
    <PlatformAuditView
      list={data}
      copy={copy}
      source={f.source}
      filters={{ store: f.store, actor: f.actor, from: f.from, to: f.to }}
    />
  )
}

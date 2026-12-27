import { auditFilters, platformAuditQuery } from '@spa/lib/platform-queries'
import PlatformAuditPage from '@spa/pages/platform-area/platform-audit-page'
import { createFileRoute } from '@tanstack/react-router'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/platform/audit/')({
  // The filters and page live in the address (links and a plain GET form), so each change reads again.
  loaderDeps: ({ search }) => auditFilters(search as SearchParams),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(platformAuditQuery(deps)),
  component: PlatformAuditPage,
})

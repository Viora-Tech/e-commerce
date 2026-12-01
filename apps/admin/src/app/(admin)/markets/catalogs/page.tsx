import type { Metadata } from 'next'
import CatalogsList from '@/components/catalogs/catalogs-list'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Catalogs' }

export default async function Page() {
  const context = await serverContext()
  const [catalogs, rollouts] = await Promise.all([
    call(appRouter.catalogs.list, undefined, { context }),
    // The Rollouts column: a member without Rollouts access sees it empty, not an error page.
    call(
      appRouter.rollouts.list,
      { statuses: ['scheduled', 'active', 'paused'] },
      { context },
    ).catch(() => []),
  ])
  const rolloutCatalogIds = [
    ...new Set(
      rollouts.flatMap((r) =>
        r.changes.flatMap((c) => (c.kind === 'catalog' ? [c.catalogId] : [])),
      ),
    ),
  ]
  return <CatalogsList catalogs={catalogs} rolloutCatalogIds={rolloutCatalogIds} />
}

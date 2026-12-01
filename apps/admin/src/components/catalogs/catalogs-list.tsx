'use client'

import type { CatalogSummary } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Layers, PackageOpen } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import Link from 'next/link'
import { useState } from 'react'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import PillTabs from '@/components/layout/pill-tabs'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { routes } from '@/lib/routes'
import CatalogRow from './catalog-row'

type CatalogsListProps = {
  catalogs: CatalogSummary[]
}

type StatusTab = 'all' | CatalogSummary['status']

const TABS: StatusTab[] = ['all', 'active', 'draft']
const HEAD = 'h-10 px-3 text-left text-caption font-medium text-muted-foreground'

/**
 * Markets › Catalogs, laid out as Shopify's: the small "Catalogs" title with Create catalog, no
 * summary line; one card with All / Active / Draft tabs on top and a grey-headed table of the
 * markets each catalog is assigned to, its fixed prices, its overall adjustment and its products.
 */
export default function CatalogsList({ catalogs }: CatalogsListProps) {
  // Hooks
  const copy = useCopy(catalogsContent)
  const { hasPermission } = usePermissions()
  const [tab, setTab] = useState<StatusTab>('all')

  // Helpers
  const countOf = (t: StatusTab) =>
    t === 'all' ? catalogs.length : catalogs.filter((c) => c.status === t).length

  // Render logic
  const createButton = hasPermission(permissions.SETTINGS_MANAGE) ? (
    <Button nativeButton={false} render={<Link href={routes.catalogs.new()} />}>
      {copy.create}
    </Button>
  ) : null
  const shown = tab === 'all' ? catalogs : catalogs.filter((c) => c.status === tab)

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.title, href: routes.catalogs.list(), icon: Layers }}
        actions={createButton}
      />
      {catalogs.length === 0 ? (
        <EmptyState
          variant="page"
          icon={PackageOpen}
          heading={copy.empty.heading}
          body={copy.empty.body}
          action={createButton}
        />
      ) : (
        <Card className="gap-0 overflow-hidden rounded-lg p-0">
          <div className="border-b px-3 py-2">
            <PillTabs
              variant="segmented"
              tabs={TABS.map((t) => ({ value: t, label: copy.tabs[t], count: countOf(t) }))}
              value={tab}
              onChange={setTab}
            />
          </div>
          <table className="w-full border-collapse text-body">
            <thead className="bg-muted/60">
              <tr>
                <th className={HEAD}>{copy.columns.name}</th>
                <th className={HEAD}>{copy.columns.status}</th>
                <th className={cn(HEAD, 'hidden sm:table-cell')}>{copy.columns.markets}</th>
                <th className={cn(HEAD, 'hidden lg:table-cell')}>{copy.columns.overrides}</th>
                <th className={cn(HEAD, 'hidden md:table-cell')}>{copy.columns.adjustment}</th>
                <th className={cn(HEAD, 'text-right')}>{copy.columns.products}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <CatalogRow key={c.id} catalog={c} />
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? (
            <div className="border-t">
              <EmptyState variant="plain" body={copy.noneInTab} />
            </div>
          ) : null}
        </Card>
      )}
    </PageBody>
  )
}

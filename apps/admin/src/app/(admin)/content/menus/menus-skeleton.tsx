'use client'

import { siteConfig } from '@commerce/config/site'
import { ListTree } from '@commerce/ui/icons'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { MENU_HIDDEN_COLUMNS, menuColumns } from '@/components/navigation/menu-columns'
import ResourceTable from '@/components/table/resource-table'
import { menusContent } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

function noop() {}

/**
 * Menus while the route loads: the real "Menus" bar with stand-ins for Header and footer, URL
 * redirects and Create menu, and the table with the menu columns.
 */
export default function MenusSkeleton() {
  // Hooks
  const copy = useCopy(menusContent)

  // Render logic
  return (
    <PageBody aria-busy="true">
      <MarketsTopBar
        section={{ label: copy.title, href: routes.content.menus(), icon: ListTree }}
        actions={<Skeleton className="h-8 w-64 rounded-md" />}
      />
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={menuColumns(copy, () => [])}
        items={[]}
        getId={(m) => m.id}
        href={() => ''}
        rowActions={() => null}
        defaultHidden={MENU_HIDDEN_COLUMNS}
        loading
        query=""
        onQueryChange={noop}
        page={1}
        perPage={siteConfig.ui.rowsPerPage.default}
        total={0}
        onPageChange={noop}
        onPerPageChange={noop}
        selectable={false}
      />
    </PageBody>
  )
}

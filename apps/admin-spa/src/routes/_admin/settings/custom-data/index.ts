import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import CustomDataSettings from '@/components/metaobjects/custom-data-settings'
import { CUSTOM_DATA_OWNERS } from '@/data/custom-data'
import { customDataContent } from '@/data/metaobjects'
import type { SearchParams } from '@/lib/list-query'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/settings/custom-data/')({
  // Old links (`?tab=products`) from the tabbed version open that kind of record's own page.
  beforeLoad: ({ location }) => {
    const raw = (location.search as SearchParams).tab
    const tab = Array.isArray(raw) ? raw[0] : raw
    const owner = CUSTOM_DATA_OWNERS.find((o) => customDataContent.tabs[o.tab].id === tab)
    if (owner) throw redirect({ href: routes.settings.customDataOwner(owner.slug) })
    if (tab === customDataContent.tabs.metaobjects.id)
      throw redirect({ href: `${routes.settings.customData()}#content-types` })
  },
  head: () => ({ meta: [{ title: 'Custom data' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(CustomDataSettings),
})

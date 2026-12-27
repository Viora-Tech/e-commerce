import CustomDataOwnerRoutePage from '@spa/pages/settings-area/custom-data-owner-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/loading'
import { ownerBySlug } from '@/data/custom-data'
import { customDataContent } from '@/data/metaobjects'

/** The kind of record's tab name in the browser tab. */
function ownerTitle(slug: string): string {
  const found = ownerBySlug(slug)
  return found ? customDataContent.tabs[found.tab].label : customDataContent.title
}

export const Route = createFileRoute('/_admin/settings/custom-data/$owner/')({
  beforeLoad: ({ params }) => {
    if (!ownerBySlug(params.owner)) throw notFound()
  },
  head: ({ params }) => ({
    meta: [{ title: ownerTitle(params.owner) }],
  }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(CustomDataOwnerRoutePage),
})

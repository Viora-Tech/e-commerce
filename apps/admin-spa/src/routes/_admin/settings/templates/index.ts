import { documentTemplatesQuery } from '@spa/lib/settings-queries'
import TemplatesRoutePage from '@spa/pages/settings-area/templates-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { documentTemplatesContent } from '@/data/document-templates'

export const Route = createFileRoute('/_admin/settings/templates/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(documentTemplatesQuery())),
  head: () => ({ meta: [{ title: documentTemplatesContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(TemplatesRoutePage),
})

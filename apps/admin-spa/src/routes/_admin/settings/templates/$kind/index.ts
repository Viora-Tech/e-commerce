import { DOCUMENT_KINDS } from '@commerce/core/document-templates'
import { documentTemplatesQuery } from '@spa/lib/settings-queries'
import TemplateDetailRoutePage from '@spa/pages/settings-area/template-detail-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/loading'
import { documentTemplatesContent } from '@/data/document-templates'

const isKind = (k: string) => (DOCUMENT_KINDS as readonly string[]).includes(k)

/** One template's editor with its live preview. */
export const Route = createFileRoute('/_admin/settings/templates/$kind/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      if (!isKind(params.kind)) throw notFound()
      const view = await context.queryClient.ensureQueryData(documentTemplatesQuery())
      if (!view.templates.some((t) => t.kind === params.kind)) throw notFound()
      return view
    }),
  head: () => ({ meta: [{ title: documentTemplatesContent.title }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(TemplateDetailRoutePage),
})

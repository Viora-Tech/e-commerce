import { themeEditorQuery } from '@spa/lib/online-store-queries'
import ThemeEditorPage from '@spa/pages/online-store-area/theme-editor-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(editor)/online-store/themes/[id]/editor/loading'

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

export const Route = createFileRoute('/_editor/online-store/themes/$id/editor/')({
  validateSearch: (s: Record<string, unknown>) => ({
    template: text(s.template),
    suffix: text(s.suffix),
    resource: text(s.resource),
    previewPath: text(s.previewPath),
  }),
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.fetchQuery(themeEditorQuery(params.id))
      if (!data.theme) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'Customize theme' }] }),
  pendingComponent: Pending,
  component: ThemeEditorPage,
})

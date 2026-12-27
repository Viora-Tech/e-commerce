import { themeCodeQuery } from '@spa/lib/online-store-queries'
import ThemeCodePage from '@spa/pages/online-store-area/theme-code-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(editor)/online-store/themes/[id]/code/loading'

export const Route = createFileRoute('/_editor/online-store/themes/$id/code/')({
  validateSearch: (s: Record<string, unknown>) => ({
    file: typeof s.file === 'string' ? s.file : undefined,
  }),
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.fetchQuery(themeCodeQuery(params.id))
      if (!data.theme) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'Edit code' }] }),
  pendingComponent: Pending,
  component: ThemeCodePage,
})

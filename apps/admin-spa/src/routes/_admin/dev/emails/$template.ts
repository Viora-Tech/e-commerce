import { devEmailQuery } from '@spa/lib/entry-queries'
import DevEmailPage from '@spa/pages/entry/dev-email-page'
import { createFileRoute, notFound } from '@tanstack/react-router'

/** Development-only render of one transactional email against sample data. */
export const Route = createFileRoute('/_admin/dev/emails/$template')({
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(devEmailQuery(params.template))
      .catch((err: { code?: string }) => {
        if (err?.code === 'NOT_FOUND') throw notFound()
        throw err
      }),
  head: () => ({ meta: [{ title: 'Email preview' }] }),
  component: DevEmailPage,
})

import { devEmailsQuery } from '@spa/lib/entry-queries'
import DevEmailsPage from '@spa/pages/entry/dev-emails-page'
import { createFileRoute, notFound } from '@tanstack/react-router'

/** Development-only index of every transactional email template (`devEmails.list`). */
export const Route = createFileRoute('/_admin/dev/emails/')({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(devEmailsQuery()).catch((err: { code?: string }) => {
      if (err?.code === 'NOT_FOUND') throw notFound()
      throw err
    }),
  head: () => ({ meta: [{ title: 'Email previews' }] }),
  component: DevEmailsPage,
})

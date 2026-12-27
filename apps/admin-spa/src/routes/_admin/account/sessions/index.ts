import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import SessionsPage from '@/components/account/sessions-page'
import { accountContent } from '@/data/account'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/account/sessions/')({
  loader: async () => ({ title: (await getCopy(accountContent)).sessions.title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? accountContent.sessions.title }],
  }),
  pendingComponent: inAccount(Pending),
  component: inAccount(SessionsPage),
})

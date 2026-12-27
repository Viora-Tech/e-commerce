import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import NotificationsPage from '@/components/account/notifications-page'
import { accountContent } from '@/data/account'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/account/notifications/')({
  loader: async () => ({ title: (await getCopy(accountContent)).notifications.title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? accountContent.notifications.title }],
  }),
  pendingComponent: inAccount(Pending),
  component: inAccount(NotificationsPage),
})

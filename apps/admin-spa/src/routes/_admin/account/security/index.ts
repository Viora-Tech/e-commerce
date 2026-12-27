import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import SecurityPage from '@/components/account/security-page'
import { accountContent } from '@/data/account'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/account/security/')({
  loader: async () => ({ title: (await getCopy(accountContent)).security.title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? accountContent.security.title }],
  }),
  pendingComponent: inAccount(Pending),
  component: inAccount(SecurityPage),
})

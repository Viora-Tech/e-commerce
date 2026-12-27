import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import ProfilePage from '@/components/account/profile-page'
import { accountContent } from '@/data/account'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/account/')({
  loader: async () => ({ title: (await getCopy(accountContent)).profile.title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? accountContent.profile.title }],
  }),
  pendingComponent: inAccount(Pending),
  component: inAccount(ProfilePage),
})

import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import LanguageRegionPage from '@/components/account/language-region-page'
import { accountContent } from '@/data/account'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/account/language/')({
  loader: async () => ({ title: (await getCopy(accountContent)).language.title }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? accountContent.language.title }],
  }),
  pendingComponent: inAccount(Pending),
  component: inAccount(LanguageRegionPage),
})

import { serverConfigQuery } from '@spa/lib/account-queries'
import { inAccount } from '@spa/shell/in-account'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/account/loading'
import Missing from '@/app/(admin)/not-found'
import BugReportsPage from '@/components/account/bug-reports/bug-reports-page'
import { myBugReportsContent } from '@/data/bug-report'
import { getCopy } from '@/lib/copy-server'

/** Account → My reports. Only where this server takes bug reports (the test server). */
export const Route = createFileRoute('/_admin/account/bug-reports/')({
  loader: async ({ context }) => {
    const [config, copy] = await Promise.all([
      context.queryClient.ensureQueryData(serverConfigQuery()),
      getCopy(myBugReportsContent),
    ])
    if (!config.bugReports) throw notFound()
    return { title: copy.title }
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? myBugReportsContent.title }] }),
  pendingComponent: inAccount(Pending),
  notFoundComponent: Missing,
  component: inAccount(BugReportsPage),
})

import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/approvals/loading'
import ApprovalsPage from '@/components/approvals/approvals-page'
import { approvalsContent } from '@/data/approvals'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/approvals/')({
  loader: async () => ({ title: await getCopy(approvalsContent).then((c) => c.title) }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? approvalsContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ApprovalsPage),
})

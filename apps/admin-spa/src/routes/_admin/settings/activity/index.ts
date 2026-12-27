import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import ActivityLogPage from '@/components/activity-log/activity-log-page'
import { activityLogContent } from '@/data/activity-log'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/activity/')({
  loader: async () => ({ title: await getCopy(activityLogContent).then((c) => c.title) }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? activityLogContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ActivityLogPage),
})

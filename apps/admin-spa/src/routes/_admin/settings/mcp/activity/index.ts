import { mcpOverviewQuery } from '@spa/lib/settings-queries'
import McpActivityRoutePage from '@spa/pages/settings-area/mcp-activity-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/mcp/activity/loading'
import { mcpContent } from '@/data/mcp'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/mcp/activity/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, c] = await Promise.all([
        context.queryClient.ensureQueryData(mcpOverviewQuery()),
        getCopy(mcpContent),
      ])
      return { title: c.activity.title }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? mcpContent.activity.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(McpActivityRoutePage),
})

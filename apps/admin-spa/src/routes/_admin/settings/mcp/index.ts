import { mcpQuery } from '@spa/lib/settings-queries'
import McpRoutePage from '@spa/pages/settings-area/mcp-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/mcp/loading'
import { mcpContent } from '@/data/mcp'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/mcp/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [data, c] = await Promise.all([
        context.queryClient.ensureQueryData(mcpQuery()),
        getCopy(mcpContent),
      ])
      if (!data.serverUrl) throw notFound()
      return { title: c.title }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? mcpContent.title }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(McpRoutePage),
})

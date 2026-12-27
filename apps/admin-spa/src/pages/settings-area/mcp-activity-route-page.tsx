import { mcpOverviewQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import McpActivityPage from '@/components/mcp/mcp-activity-page'

/** Settings › MCP › Activity: the Next page's McpActivityPage, unchanged. */
export default function McpActivityRoutePage() {
  // Hooks
  const { data: overview } = useSuspenseQuery(mcpOverviewQuery())

  // Render logic
  return <McpActivityPage store={overview.store} />
}

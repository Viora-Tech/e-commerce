import { mcpQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import McpPage from '@/components/mcp/mcp-page'
import NotFoundPage from '../not-found-page'

/** Settings › MCP: the Next page's McpPage, unchanged. */
export default function McpRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(mcpQuery())

  // Early returns
  if (!data.serverUrl) return <NotFoundPage />

  // Render logic
  return <McpPage overview={data.overview} grants={data.grants} serverUrl={data.serverUrl} />
}

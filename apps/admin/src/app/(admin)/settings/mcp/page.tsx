import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import McpPage from '@/components/mcp/mcp-page'
import { mcpContent } from '@/data/mcp'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { mcpServerUrl } from '@/lib/mcp'

export async function generateMetadata(): Promise<Metadata> {
  const copy = await getCopy(mcpContent)
  return { title: copy.title }
}

export default async function Page() {
  const context = await serverContext()
  const [overview, grants, config] = await Promise.all([
    call(appRouter.apiAccess.overview, undefined, { context }),
    call(appRouter.apiAccess.grants, undefined, { context }),
    call(appRouter.store.serverConfig, undefined, { context }),
  ])
  // `apiAccess.overview` already needs settings.read, so the admin address is always here.
  if (!config.adminUrl) notFound()
  const serverUrl = mcpServerUrl(config.adminUrl, overview.store.slug)
  return <McpPage overview={overview} grants={grants} serverUrl={serverUrl} />
}

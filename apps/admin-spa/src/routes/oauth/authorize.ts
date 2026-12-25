import { getCopy } from '@spa/adapters/server/copy-server'
import { authorizeParams, consentRequestQuery } from '@spa/lib/entry-queries'
import { fetchSession } from '@spa/lib/session'
import ConsentPage from '@spa/pages/entry/consent-page'
import RouteError from '@spa/pages/route-error'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { mcpContent } from '@/data/mcp'
import { routes } from '@/lib/routes'

/**
 * The page an MCP client (Claude, ChatGPT, Cursor) opens to sign in. Signed-out members sign
 * in first and come back; a bad redirect address is sent back to the client, like Next.
 */
export const Route = createFileRoute('/oauth/authorize')({
  validateSearch: (s: Record<string, unknown>) => authorizeParams(s),
  loaderDeps: ({ search }) => search,
  beforeLoad: async ({ search }) => {
    if (await fetchSession().catch(() => null)) return
    const query = new URLSearchParams(search as Record<string, string>).toString()
    throw redirect({ href: routes.login(`${routes.oauthAuthorize()}?${query}`) })
  },
  loader: async ({ context, deps }) => {
    const answer = await context.queryClient.fetchQuery(consentRequestQuery(deps))
    if (answer.state === 'redirect') throw redirect({ href: answer.to, reloadDocument: true })
    return { answer, params: deps, copy: await getCopy(mcpContent) }
  },
  head: () => ({ meta: [{ title: 'Allow access' }, { name: 'robots', content: 'noindex' }] }),
  component: ConsentPage,
  errorComponent: RouteError,
})

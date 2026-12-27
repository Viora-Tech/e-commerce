import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { resolveAppPage } from '@/apps/resolve-app-page'
import AppPageView from '@/components/apps/app-page-view'
import NotFoundPage from '../not-found-page'

type AppPageProps = {
  /** The path under the app root, `[]` on its first page. */
  path: string[]
}

/** An app's page or listing: the Next page's AppPageView, unchanged. */
export default function AppPage({ path }: AppPageProps) {
  // Hooks
  const { pluginId } = useParams({ strict: false })
  const { data } = useSuspenseQuery(shellQuery())

  // Helpers
  const app = data.shell?.apps?.find((a) => a.id === pluginId)
  const resolved = app ? resolveAppPage(app, path) : null

  // Early returns
  if (!app || !resolved) return <NotFoundPage />

  // Render logic
  return (
    <AppPageView
      app={app}
      resolved={resolved}
      statusPill={data.shell?.appBars?.[app.id]?.statusPill ?? null}
    />
  )
}

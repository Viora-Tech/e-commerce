import { themeEditorQuery } from '@spa/lib/online-store-queries'
import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams, useSearch } from '@tanstack/react-router'
import ThemeEditorView from '@/components/themes/customize/theme-editor-view'
import NotFoundPage from '../not-found-page'

/** Customize theme: the Next page's ThemeEditorView, unchanged. */
export default function ThemeEditorPage() {
  // Hooks
  const { id } = useParams({ from: '/_editor/online-store/themes/$id/editor/' })
  const query = useSearch({ from: '/_editor/online-store/themes/$id/editor/' })
  const { data: shell } = useSuspenseQuery(shellQuery())
  const { data } = useSuspenseQuery(themeEditorQuery(id))

  // Helpers
  const activeId = shell.session.session.activeOrganizationId ?? null
  const active = shell.stores.find((s) => s.id === activeId) ?? null

  // Early returns
  if (!data.theme) return <NotFoundPage />

  // Render logic
  return (
    <ThemeEditorView
      theme={data.theme}
      origin={data.origin}
      me={data.me}
      apps={data.apps}
      themes={data.themes}
      aiStatus={data.aiStatus}
      store={active ? { id: active.id, name: active.name } : null}
      user={{ name: shell.session.user.name, email: shell.session.user.email }}
      preloadedLiquid={data.liquidInfo}
      engine={data.engine}
      query={query}
    />
  )
}

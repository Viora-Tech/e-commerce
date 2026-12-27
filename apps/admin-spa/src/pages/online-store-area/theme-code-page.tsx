import { themeCodeQuery } from '@spa/lib/online-store-queries'
import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams, useSearch } from '@tanstack/react-router'
import ThemeCodeEditor from '@/components/themes/code/theme-code-editor'
import NotFoundPage from '../not-found-page'

/** Edit code: the Next page's ThemeCodeEditor, unchanged. */
export default function ThemeCodePage() {
  // Hooks
  const { id } = useParams({ from: '/_editor/online-store/themes/$id/code/' })
  const { file } = useSearch({ from: '/_editor/online-store/themes/$id/code/' })
  const { data: shell } = useSuspenseQuery(shellQuery())
  const { data } = useSuspenseQuery(themeCodeQuery(id))

  // Early returns
  if (!data.theme) return <NotFoundPage />

  // Render logic
  const { theme } = data
  return (
    <ThemeCodeEditor
      theme={{ id: theme.id, name: theme.name, role: theme.role, previewToken: theme.previewToken }}
      origin={data.origin}
      me={shell.session.user.name || shell.session.user.email}
      initialFile={file && file.length <= 300 ? file : null}
    />
  )
}

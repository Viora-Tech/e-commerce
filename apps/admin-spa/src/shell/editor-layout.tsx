import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Outlet } from '@tanstack/react-router'
import EditorToaster from '@/components/layout/editor-toaster'
import StorageScopeProvider from '@/components/layout/storage-scope-provider'
import AccentStyle from './accent-style'

/**
 * The Next `(editor)/layout.tsx` in the browser: the store's storage scope, its accent colour
 * and the editor's toaster around a full-screen tool. The test-server bug report button is
 * left out, as in the SPA's admin shell.
 */
export default function EditorLayout() {
  // Hooks
  const { data } = useSuspenseQuery(shellQuery())

  // Render logic
  const activeId = data.session.session.activeOrganizationId ?? null
  return (
    <StorageScopeProvider storeId={activeId} userId={data.session.user.id}>
      <AccentStyle organizationId={activeId} />
      <Outlet />
      <EditorToaster />
    </StorageScopeProvider>
  )
}

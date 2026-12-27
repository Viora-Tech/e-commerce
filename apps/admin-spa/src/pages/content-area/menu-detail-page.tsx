import { menuQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import MenuEditor from '@/components/navigation/menu-editor'
import { placementsFor } from '@/components/navigation/placements'
import NotFoundPage from '../not-found-page'

/** One menu: the Next page's MenuEditor, unchanged. */
export default function MenuDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/content/menus/$id/' })
  const { data } = useSuspenseQuery(menuQuery(id))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  return (
    <MenuEditor
      menu={data.menu}
      placements={placementsFor(data.menu.handle, data.settings, data.themePlacements)}
    />
  )
}

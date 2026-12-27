import { useOpenedSearch } from '@spa/lib/use-opened-search'
import InstalledApps from '@/components/apps/installed/installed-apps'

/** `/apps`, and `/apps?details=<id>` with one app's details open (the app frame's Manage app). */
export default function AppsListPage() {
  // Hooks
  const { details } = useOpenedSearch()

  // Render logic
  return <InstalledApps detailsId={Array.isArray(details) ? details[0] : details} />
}

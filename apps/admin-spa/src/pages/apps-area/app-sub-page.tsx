import { useParams } from '@tanstack/react-router'
import AppPage from './app-page'

/** The splat as path segments, the way Next passes `[[...path]]`. */
const appPath = (splat: string | undefined): string[] =>
  splat ? splat.split('/').map(decodeURIComponent) : []

/** `/apps/<pluginId>/<path>`: one of the app's other pages. */
export default function AppSubPage() {
  // Hooks
  const { _splat } = useParams({ from: '/_admin/apps/$pluginId/$' })

  // Render logic
  return <AppPage path={appPath(_splat)} />
}

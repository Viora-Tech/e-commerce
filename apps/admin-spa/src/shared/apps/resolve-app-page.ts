import type { AppSummary } from '@/lib/app-summary'
import { matchAppPage } from './match-app-page'
import { ADMIN_APPS } from './registry'

/** What `/apps/<pluginId>/<path>` shows: the app's listing (not installed) or one of its pages. */
export type ResolvedAppPage =
  | { kind: 'listing' }
  | {
      kind: 'page'
      registered: (typeof ADMIN_APPS)[string]
      /** The manifest path of the page, e.g. `''` or `'invoices/[id]'`. */
      path: string
      params: Record<string, string>
    }

/** The page for an app address; null when the installed app has no such page (a 404). */
export function resolveAppPage(app: AppSummary, path: readonly string[]): ResolvedAppPage | null {
  if (!app.installed) return { kind: 'listing' }
  const registered = ADMIN_APPS[app.id]
  if (!registered) return null
  const match = matchAppPage(app.admin.pages, path)
  if (!match || !registered.pages[match.page.path]) return null
  return { kind: 'page', registered, path: match.page.path, params: match.params }
}

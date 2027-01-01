/**
 * Which manifest page an app address opens, and the tab title it shows. Pure (no page
 * components), so a router loader can use it without loading every app's screens.
 */

/**
 * The manifest page matching a path under the app root, with its params:
 * `invoices/abc` matches `invoices/[id]` with `{ id: 'abc' }`.
 */
export function matchAppPage<T extends { path: string }>(
  pages: readonly T[],
  segments: readonly string[],
): { page: T; params: Record<string, string> } | null {
  for (const page of pages) {
    const pattern = page.path === '' ? [] : page.path.split('/')
    if (pattern.length !== segments.length) continue
    const params: Record<string, string> = {}
    const ok = pattern.every((part, i) => {
      const seg = segments[i] ?? ''
      const dyn = /^\[(\w+)\]$/.exec(part)
      if (dyn?.[1]) {
        params[dyn[1]] = seg
        return true
      }
      return part === seg
    })
    if (ok) return { page, params }
  }
  return null
}

type TitledApp = {
  name: string
  installed: boolean
  admin: { pages: readonly { path: string; navLabel?: string | undefined }[] }
}

/** The tab title: the app's name, with the page's tab label after the first page. */
export function appPageTitle(app: TitledApp | undefined, path: readonly string[]): string {
  if (!app) return 'Apps'
  const page = app.installed ? matchAppPage(app.admin.pages, path)?.page : undefined
  const first = app.admin.pages.find((p) => p.navLabel)
  return page?.navLabel && page.path !== first?.path ? `${page.navLabel} · ${app.name}` : app.name
}

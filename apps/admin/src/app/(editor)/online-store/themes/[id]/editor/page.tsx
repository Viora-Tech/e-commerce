import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import ThemeEditorView from '@/components/themes/customize/theme-editor-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { auth, getSession } from '@/lib/auth'
import { routes } from '@/lib/routes'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Customize theme' }

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    template?: string
    suffix?: string
    resource?: string
    previewPath?: string
  }>
}

export default async function Page({ params, searchParams }: Props) {
  const { id } = await params
  const query = await searchParams
  const session = await getSession()
  if (!session) redirect(routes.login())
  const context = await serverContext()
  const [theme, me, apps, themes, aiStatus, orgs, liquidInfo, prefs] = await Promise.all([
    call(appRouter.themes.get, { id }, { context }).catch(() => null),
    call(appRouter.staff.me, {}, { context }).catch(() => null),
    call(appRouter.apps.list, undefined, { context }).catch(() => []),
    call(appRouter.themes.list, undefined, { context }).catch(() => []),
    call(appRouter.ai.status, undefined, { context }).catch(() => null),
    auth()
      .api.listOrganizations({ headers: await headers() })
      .catch(() => []),
    // Imported themes: schemas and head with the page, so the canvas renders on first paint
    // instead of after the editor's own round trip (#1314). Undefined lets the editor ask.
    call(appRouter.themes.import.editor, { themeId: id }, { context }).catch(() => undefined),
    // Online Store › Preferences: which editor this store opens (`editor.engine`, default Puck).
    call(appRouter.store.getPreferences, undefined, { context }).catch(() => null),
  ])

  if (!theme) notFound()
  const activeId =
    (session.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null
  const active = orgs.find((o) => o.id === activeId) ?? null
  return (
    <ThemeEditorView
      theme={theme}
      origin={await storefrontOrigin()}
      me={me}
      apps={apps}
      themes={themes}
      aiStatus={aiStatus}
      store={active ? { id: active.id, name: active.name } : null}
      user={{ name: session.user.name, email: session.user.email }}
      preloadedLiquid={liquidInfo}
      engine={prefs?.editor.engine}
      query={query}
    />
  )
}

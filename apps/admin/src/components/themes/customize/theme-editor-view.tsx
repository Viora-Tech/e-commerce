import { permissions } from '@commerce/core/permissions'
import { TEMPLATE_KINDS, TEMPLATE_SUFFIX, type TemplateKind } from '@commerce/core/theme'
import CustomizeEditor from '@/components/themes/customize/customize-editor'
import ThemePacksProvider from '@/components/themes/customize/theme-packs-provider'
import OwnEditor from '@/components/themes/own-editor/own-editor'
import type { api } from '@/lib/api-client'

type Read<T extends (...args: never[]) => unknown> = Awaited<ReturnType<T>>

type ThemeEditorViewProps = {
  theme: NonNullable<Read<typeof api.themes.get>>
  /** The store's public origin. */
  origin: string
  /** `staff.me`; null when it could not be read. */
  me: Read<typeof api.staff.me> | null
  apps: { id: string; installed: boolean }[]
  themes: Read<typeof api.themes.list>
  aiStatus: Read<typeof api.ai.status> | null
  /** The store being edited; null when none is picked. */
  store: { id: string; name: string } | null
  user: { name: string; email: string }
  /** An imported theme's schemas and head (#1314); undefined lets the editor ask. */
  preloadedLiquid: Read<typeof api.themes.import.editor> | undefined
  /** Online Store › Preferences `editor.engine` (default Puck). */
  engine: string | undefined
  /** The address's `?template=&suffix=&resource=&previewPath=`. */
  query: { template?: string; suffix?: string; resource?: string; previewPath?: string }
}

const isKind = (value: string | undefined): value is TemplateKind =>
  (TEMPLATE_KINDS as readonly string[]).includes(value ?? '')

/**
 * Customize theme: the Puck editor, or the new editor where the store switched it on. Shared by
 * the Next page and the SPA route.
 */
export default function ThemeEditorView({
  theme,
  origin,
  me,
  apps,
  themes,
  aiStatus,
  store,
  user,
  preloadedLiquid,
  engine,
  query,
}: ThemeEditorViewProps) {
  // Helpers
  // The rail's tile reuses the live theme's logo, like the admin sidebar's brand mark.
  const logoUrl = themes.find((t) => t.role === 'main')?.settings.brand.logo?.url ?? null
  const canPublish =
    me?.isOwner === true || (me?.permissions ?? []).includes(permissions.ONLINE_STORE_PUBLISH)
  const template = isKind(query.template) ? query.template : 'home'
  const suffix = query.suffix && TEMPLATE_SUFFIX.test(query.suffix) ? query.suffix : ''
  const resource = query.resource && /^[0-9a-f-]{36}$/.test(query.resource) ? query.resource : null
  const installedApps = apps.filter((a) => a.installed).map((a) => a.id)

  // Early returns
  // The new editor (phase 1), only where the store switched it on (a testing switch). Imported
  // themes open in it too: their own sections edit fully, Liquid sections have no settings yet.
  if (engine === 'own')
    return (
      <ThemePacksProvider themeId={theme.id} packs={theme.packs}>
        <OwnEditor
          theme={theme}
          origin={origin}
          canPublish={canPublish}
          installedApps={installedApps}
          initial={{ template, suffix, resource }}
          store={{ id: store?.id ?? null, name: store?.name ?? '' }}
          aiEnabled={aiStatus?.assistant === true}
          me={user.name || user.email}
        />
      </ThemePacksProvider>
    )

  // Render logic
  return (
    // This theme's section packs: which pack sections (Zero Drift…) the editor offers.
    <ThemePacksProvider themeId={theme.id} packs={theme.packs}>
      <CustomizeEditor
        theme={theme}
        origin={origin}
        canPublish={canPublish}
        store={{
          id: store?.id ?? null,
          name: store?.name ?? '',
          domain: new URL(origin).host,
          logoUrl,
        }}
        user={{ name: user.name, email: user.email }}
        ai={{ connected: aiStatus?.configured === true, assistant: aiStatus?.assistant === true }}
        liveName={themes.find((t) => t.role === 'main' && t.id !== theme.id)?.name ?? null}
        installedApps={installedApps}
        preloadedLiquid={preloadedLiquid}
        initial={{
          template,
          suffix,
          resource,
          // The store page the canvas was on: a path on the store, nothing else.
          previewPath:
            query.previewPath && /^\/(?!\/)[^\s]{0,300}$/.test(query.previewPath)
              ? query.previewPath
              : null,
        }}
      />
    </ThemePacksProvider>
  )
}

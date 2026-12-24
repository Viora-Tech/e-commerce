'use client'

import type { Theme } from '@commerce/core/theme'
import type { Editor } from '@commerce/editor-core'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { useEffect, useState } from 'react'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { previewDefaultMode, useDeviceDark } from '@/lib/customize-preview-root'
import type { OwnConfig } from '@/lib/own-editor/config'
import type { PageRef } from '@/lib/own-editor/load'
import { EditorContext, OwnConfigContext } from '@/lib/own-editor/use-editor'
import { useEditorKeys } from '@/lib/own-editor/use-editor-keys'
import { jsonUsesScheme, PageSchemeUseContext } from '@/lib/page-scheme-use'
import { routes } from '@/lib/routes'
import { pathForRoute } from '@/lib/storefront-route'
import { useCustomizePreview } from '@/lib/use-customize-preview'
import { useImportedThemeSettings } from '@/lib/use-imported-theme-settings'
import EditorSettingsPanel from '../customize/editor-settings-panel'
import TemplatePicker from '../customize/template-picker'
import type { ThemeItem } from '../theme-types'
import OwnCanvas from './own-canvas'
import OwnInspector from './own-inspector'
import OwnLayers from './own-layers'
import OwnTopBar from './own-top-bar'

type OwnEditorBodyProps = {
  editor: Editor
  config: OwnConfig
  record: ThemeItem
  origin: string
  page: PageRef
  /** The product, collection or page the template is previewed with (`?resource=`). */
  resource: string | null
  settings: Theme
  onSettings: (next: Theme) => void
  changes: number
  saving: boolean
  publishing: boolean
  onSave: () => void
  onPublish?: (() => void) | undefined
  onPage: (next: PageRef) => void
}

const NOOP = () => undefined

/**
 * The own editor's screen for one open page: top bar; on the left Sections (Layers) and Theme
 * settings; the store page in the middle; the selected part's settings on the right. Keys:
 * Ctrl/Cmd+Z, Shift+Z, Delete, Escape, Ctrl/Cmd+S (`lib/own-editor/keys.ts`).
 */
export default function OwnEditorBody({
  editor,
  config,
  record,
  origin,
  page,
  resource,
  settings,
  onSettings,
  changes,
  saving,
  publishing,
  onSave,
  onPublish,
  onPage,
}: OwnEditorBodyProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.tabs)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [modePick, setModePick] = useState<'light' | 'dark' | null>(null)
  const [alternates, setAlternates] = useState<{ template: string; suffix: string }[]>([])
  const preview = useCustomizePreview(page.key, resource)
  const deviceDark = useDeviceDark()
  const imported = useImportedThemeSettings(record.id, null)
  useEditorKeys(editor, onSave)
  useEffect(() => {
    let active = true
    api.themes.templates.list({ themeId: record.id }).then(
      (rows) => active && setAlternates(rows),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [record.id])

  // Helpers
  const usesScheme = (schemeId: string) => jsonUsesScheme(JSON.stringify(editor.save()), schemeId)

  // Render logic
  const mode = settings.darkMode.enabled
    ? (modePick ?? previewDefaultMode(settings.darkMode, deviceDark))
    : 'light'
  const selected = preview.selected
  const path = pathForRoute(page.key, page.suffix, selected?.handle ?? null, selected?.blog) ?? '/'
  return (
    <EditorContext.Provider value={editor}>
      <OwnConfigContext.Provider value={config}>
        <div className="flex h-dvh flex-col bg-background">
          <OwnTopBar
            exitHref={routes.onlineStore.themes()}
            themeName={record.name}
            picker={
              <TemplatePicker
                themeId={record.id}
                value={page}
                alternates={alternates}
                onChange={onPage}
                onCreate={NOOP}
                onManaged={NOOP}
              />
            }
            device={device}
            onDevice={setDevice}
            changes={changes}
            saving={saving}
            publishing={publishing}
            onPublish={onPublish}
            onSave={onSave}
          />
          <div className="flex min-h-0 flex-1">
            <Tabs
              defaultValue="sections"
              className="flex w-72 shrink-0 flex-col gap-0 border-r bg-card"
            >
              <TabsList className="m-2 grid grid-cols-2">
                <TabsTrigger value="sections">{copy.sections}</TabsTrigger>
                <TabsTrigger value="theme">{copy.theme}</TabsTrigger>
              </TabsList>
              <TabsContent value="sections" className="min-h-0 flex-1">
                <OwnLayers className="h-full" />
              </TabsContent>
              <TabsContent value="theme" className="min-h-0 flex-1 overflow-y-auto">
                <PageSchemeUseContext.Provider value={usesScheme}>
                  <EditorSettingsPanel
                    themeId={record.id}
                    info={null}
                    imported={imported}
                    settings={settings}
                    mode={mode}
                    onChange={onSettings}
                    onMode={setModePick}
                  />
                </PageSchemeUseContext.Provider>
              </TabsContent>
            </Tabs>
            <OwnCanvas
              origin={origin}
              token={record.previewToken}
              path={path}
              template={page.key}
              device={device}
              theme={{ settings, mode }}
            />
            <OwnInspector className="w-80 shrink-0 border-l bg-card" />
          </div>
        </div>
      </OwnConfigContext.Provider>
    </EditorContext.Provider>
  )
}

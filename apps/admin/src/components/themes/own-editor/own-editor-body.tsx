'use client'

import type { Theme } from '@commerce/core/theme'
import type { Editor, NodeId } from '@commerce/editor-core'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { previewDefaultMode, useDeviceDark } from '@/lib/customize-preview-root'
import {
  EditingThemeIdContext,
  type LiquidBlockFocus,
  LiquidBlocksContext,
  OpenPageContext,
} from '@/lib/customize-theme-context'
import { lazyPart } from '@/lib/lazy-part'
import { type AddTarget, addTarget } from '@/lib/own-editor/add-target'
import type { OwnConfig } from '@/lib/own-editor/config'
import { rowName } from '@/lib/own-editor/layers'
import type { PageRef } from '@/lib/own-editor/load'
import { EditorContext, OwnConfigContext } from '@/lib/own-editor/use-editor'
import { useEditorKeys } from '@/lib/own-editor/use-editor-keys'
import { jsonUsesScheme, PageSchemeUseContext } from '@/lib/page-scheme-use'
import { routes } from '@/lib/routes'
import { pathForRoute } from '@/lib/storefront-route'
import { useCustomizePreview } from '@/lib/use-customize-preview'
import { useImportedThemeSettings } from '@/lib/use-imported-theme-settings'
import { refAfterChange, type TemplateChange } from '@/lib/use-template-manager'
import type { AskAiTarget } from '../customize/ai-panel'
import EditorSettingsPanel from '../customize/editor-settings-panel'
import TemplatePicker, { templateLabel } from '../customize/template-picker'
import { useCreateTemplate } from '../customize/use-create-template'
import { useEditorMessages } from '../customize/use-editor-messages'
import { previewUrl, type ThemeItem } from '../theme-types'
import OwnAddDialog from './own-add-dialog'
import OwnCanvas from './own-canvas'
import OwnLayers from './own-layers'
import OwnSelectedBlock from './own-selected-block'
import OwnSidePanel from './own-side-panel'
import OwnTopBar, { type OwnSide } from './own-top-bar'

// App embeds and the command bar read every app's blocks (and the Puck field kit): loaded when
// first opened, so the editor itself stays small.
const AppsPanel = lazyPart(() => import('../customize/apps-panel'))
const OwnCommandBar = lazyPart(() => import('./own-command-bar'))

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
  onPage: (next: PageRef, moved?: boolean) => void
  /** The store's installed apps: their app embeds are listed. */
  installedApps: string[]
  /** The member editing, for version history's "Now" row. */
  me: string
  /** A version was restored: the page loads again. */
  onReload: () => void
  /** Writes the edits still waiting (before a template is copied). */
  onFlush: () => Promise<unknown>
  /** The store's AI assistant, for Build with AI. */
  ai: { storeId: string | null; enabled: boolean }
}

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
  onFlush,
  installedApps,
  me,
  onReload,
  ai,
}: OwnEditorBodyProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.tabs)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [modePick, setModePick] = useState<'light' | 'dark' | null>(null)
  // A list item picked in Layers (an announcement, a slide): the inspector shows it alone.
  const [itemFocus, setItemFocus] = useState<LiquidBlockFocus | null>(null)
  const [adding, setAdding] = useState<AddTarget | null>(null)
  const [side, setSide] = useState<OwnSide>('inspector')
  const [tab, setTab] = useState<'sections' | 'theme' | 'apps'>('sections')
  const [commandOpen, setCommandOpen] = useState(false)
  const [aiTarget, setAiTarget] = useState<AskAiTarget | null>(null)
  const [alternates, setAlternates] = useState<{ template: string; suffix: string }[]>([])
  const preview = useCustomizePreview(page.key, resource)
  const deviceDark = useDeviceDark()
  const imported = useImportedThemeSettings(record.id, null)
  const messages = useEditorMessages()
  const createTemplate = useCreateTemplate({
    themeId: record.id,
    current: page,
    alternates,
    messages,
    flush: onFlush,
    onCreated: (next) => onPage(next),
  })
  const templates = useCopy(customizeContent.templates)
  useEditorKeys(editor, onSave, () => setCommandOpen(true))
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

  // Event handlers
  const loadAlternates = () =>
    api.themes.templates.list({ themeId: record.id }).then(setAlternates, () => undefined)
  const handleManaged = (change: TemplateChange) => {
    void loadAlternates()
    const next = refAfterChange(page, change)
    if (next) onPage(next, true)
  }

  const handleAsk = (id: NodeId) => {
    const node = editor.node(id)
    editor.select(id)
    if (node) setAiTarget({ blockId: node.sid, label: rowName(node, config.labelOf) })
    setSide('ai')
  }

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
        <LiquidBlocksContext.Provider
          value={{ fields: null, focus: itemFocus, setFocus: setItemFocus }}
        >
          <EditingThemeIdContext.Provider value={record.id}>
            <OpenPageContext.Provider value={page}>
              <OwnSelectedBlock>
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
                        onCreate={createTemplate.open}
                        onManaged={handleManaged}
                      />
                    }
                    device={device}
                    onDevice={setDevice}
                    changes={changes}
                    saving={saving}
                    publishing={publishing}
                    onPublish={onPublish}
                    onSave={onSave}
                    side={side}
                    onSide={setSide}
                  />
                  <div className="flex min-h-0 flex-1">
                    <Tabs
                      value={tab}
                      onValueChange={(next) => setTab(next as typeof tab)}
                      className="flex w-72 shrink-0 flex-col gap-0 border-r bg-card"
                    >
                      <TabsList className="m-2 grid grid-cols-3">
                        <TabsTrigger value="sections">{copy.sections}</TabsTrigger>
                        <TabsTrigger value="theme">{copy.theme}</TabsTrigger>
                        <TabsTrigger value="apps">{copy.apps}</TabsTrigger>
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
                      <TabsContent value="apps" className="min-h-0 flex-1 overflow-y-auto">
                        <AppsPanel
                          installed={installedApps}
                          theme={settings}
                          onChange={onSettings}
                        />
                      </TabsContent>
                    </Tabs>
                    <OwnCanvas
                      origin={origin}
                      token={record.previewToken}
                      path={path}
                      template={page.key}
                      device={device}
                      theme={{ settings, mode }}
                      onAdd={(section, before) => setAdding(addTarget(editor.doc, section, before))}
                      onAsk={handleAsk}
                    />
                    <OwnSidePanel
                      side={side}
                      record={record}
                      pageLabel={templateLabel(page, templates)}
                      ai={ai}
                      me={me}
                      dirty={changes > 0}
                      onRestored={onReload}
                      aiTarget={aiTarget}
                    />
                  </div>
                  <OwnAddDialog target={adding} onClose={() => setAdding(null)} />
                  {createTemplate.dialog}
                  {commandOpen ? (
                    <OwnCommandBar
                      open={commandOpen}
                      onOpenChange={setCommandOpen}
                      alternates={alternates}
                      onPage={onPage}
                      settings={settings}
                      onSettings={onSettings}
                      installedApps={installedApps}
                      onTab={setTab}
                      onAi={() => setSide('ai')}
                      onHistory={() => setSide('history')}
                      onAdd={() =>
                        setAdding(addTarget(editor.doc, editor.store.get().selected, false))
                      }
                      onDevice={setDevice}
                      onSave={onSave}
                      onPublish={onPublish}
                      previewHref={previewUrl(origin, record.previewToken, path)}
                      dirty={changes > 0}
                      live={record.role === 'main'}
                    />
                  ) : null}
                </div>
              </OwnSelectedBlock>
            </OpenPageContext.Provider>
          </EditingThemeIdContext.Provider>
        </LiquidBlocksContext.Provider>
      </OwnConfigContext.Provider>
    </EditorContext.Provider>
  )
}

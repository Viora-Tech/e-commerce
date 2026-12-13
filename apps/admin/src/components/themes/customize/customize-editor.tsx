'use client'

import type { TemplateKind } from '@commerce/core/theme'
import { type Data, Puck } from '@puckeditor/core'
import '@/styles/vendor-puck.css'
import '@/styles/vendor-blocks.css'
import '@/styles/vendor-editor.css'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { sameThemeSettings } from '@/lib/customize-app-embeds'
import { createCustomizeConfig } from '@/lib/customize-config'
import { type CustomizeDoc, loadedDocs } from '@/lib/customize-doc'
import {
  FONT_SAMPLES,
  isDesktopHome,
  isSourceError,
  LOAD_TIMEOUT_MS,
  leftoverDrafts,
  revealInserted,
  sameRef,
} from '@/lib/customize-editor'
import { CUSTOMIZE_OVERRIDES } from '@/lib/customize-overrides'
import { customizePreviewPath } from '@/lib/customize-preview-path'
import { previewDefaultMode, useDeviceDark } from '@/lib/customize-preview-root'
import { legacyMenuBlocks, loadStoreMenus } from '@/lib/customize-store-menus'
import { useThemePacks } from '@/lib/customize-theme-context'
import { scopeFor } from '@/lib/dynamic-sources'
import { useInboxEmbedFor } from '@/lib/inbox-embed-store'
import { routes } from '@/lib/routes'
import { useCodeDrafts } from '@/lib/use-code-drafts'
import { useCustomizeMetadata } from '@/lib/use-customize-metadata'
import { useCustomizePreview } from '@/lib/use-customize-preview'
import { useImportedThemeSettings } from '@/lib/use-imported-theme-settings'
import { useLeaveWarning } from '@/lib/use-leave-warning'
import { type LiquidEditorInfo, useLiquidTheme } from '@/lib/use-liquid-theme'
import { useStoreCanvas } from '@/lib/use-store-canvas'
import { partsOf, useTemplateDrafts } from '@/lib/use-template-drafts'
import type { TemplateChange } from '@/lib/use-template-manager'
import { useThemeThumbnail } from '@/lib/use-theme-thumbnail'
import type { PreviewDevice } from '../theme-preview'
import { previewUrl, type ThemeItem } from '../theme-types'
import AppsPanel from './apps-panel'
import CreateTemplateDialog, { type AlternateKind } from './create-template-dialog'
import CustomizeContexts from './customize-contexts'
import CustomizeHotkeys from './customize-hotkeys'
import CustomizeLayout from './customize-layout'
import CustomizeTopBar from './customize-top-bar'
import EditorLoading from './editor-loading'
import ImportedThemeSettings from './imported-theme-settings'
import PagesPanel from './pages-panel'
import PublishThemeDialog from './publish-theme-dialog'
import ResourcePicker from './resource-picker'
import SectionRemovedToast from './section-removed-toast'
import TemplatePicker, { editorPages, type TemplateRef, templateLabel } from './template-picker'
import ThemePanel from './theme-panel'
import { useEditorMessages } from './use-editor-messages'

type CustomizeEditorProps = {
  theme: ThemeItem
  /** The storefront origin, for the Preview link. */
  origin: string
  canPublish: boolean
  /** Installed app ids, read on the server so Puck mounts once with the real Apps tab. */
  installedApps: string[]
  initial: {
    template: TemplateKind
    suffix: string
    resource: string | null
    /** The store page the canvas was on (`?previewPath=`), for an imported theme. */
    previewPath?: string | null | undefined
  }
  /** An imported theme's schemas and head, loaded with the page (#1314); null for ours. */
  preloadedLiquid?: LiquidEditorInfo | null | undefined
  /** The store being edited: the rail's tile and the left panel's heading. */
  store: { id: string | null; name: string; domain: string; logoUrl: string | null }
  /** The signed-in member, named in Version history. */
  user: { name: string; email: string }
  /** AI is set up (the "AI connected" chip) and the assistant is on for this member (AI tab). */
  ai: { connected: boolean; assistant: boolean }
  /** The store's live theme, named in the publish confirmation; null when there is none. */
  liveName: string | null
}

type Loaded = { ref: TemplateRef; doc: CustomizeDoc; nonce: number }

/**
 * Online Store › Themes › Customize. Puck is the engine: one document per template (with the header
 * and footer groups as root zones), so the tree, the preview, the inspector and undo all share
 * Puck's state. Edits autosave as drafts of this theme; Save commits them, which for the live theme
 * is what shoppers see.
 */
export default function CustomizeEditor({
  theme,
  origin,
  canPublish,
  installedApps,
  initial,
  preloadedLiquid,
  store,
  user,
  ai,
  liveName,
}: CustomizeEditorProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const messages = useEditorMessages()
  const [record, setRecord] = useState(theme)
  const [settings, setSettings] = useState(theme.settings)
  const [ref, setRef] = useState<TemplateRef>({ key: initial.template, suffix: initial.suffix })
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [switching, setSwitching] = useState(false)
  const [alternates, setAlternates] = useState<{ template: string; suffix: string }[]>([])
  const [templatesDirty, setTemplatesDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [creating, setCreating] = useState<'closed' | 'open' | 'busy'>('closed')
  const [creatingKind, setCreatingKind] = useState<AlternateKind | null>(null)
  const [device, setDevice] = useState<PreviewDevice>('desktop')
  /** The toolbar's Light/Dark pick; until the first click the preview follows the theme's default. */
  const [modePick, setModePick] = useState<'light' | 'dark' | null>(null)
  const [nonce, setNonce] = useState(0)
  /** The first page could not be loaded (an error, or no answer in `LOAD_TIMEOUT_MS`). */
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // `<Puck>` reads `config` only at mount: installed apps and theme packs come from the server.
  const themePacks = useThemePacks()
  const [config] = useState(() => createCustomizeConfig(new Set(installedApps), themePacks))
  const drafts = useTemplateDrafts(record.id, () => toast.error(copy.draftFailed))
  const codeDrafts = useCodeDrafts(record.id, record.imported)
  const preview = useCustomizePreview(ref.key, initial.resource)
  const deviceDark = useDeviceDark()
  // An imported Shopify theme: section fields from each `{% schema %}`; its own Theme settings
  // (`settings_schema.json`), kept by Save, and its head for the canvas with them in place.
  const liquidTheme = useLiquidTheme(record.id, preloadedLiquid)
  const importedSettings = useImportedThemeSettings(record.id, liquidTheme.info)
  // Every theme's canvas is the real store page (`use-store-canvas`).
  const canvas = useStoreCanvas({
    origin,
    token: record.previewToken,
    ref,
    preview,
    initialPath: initial.previewPath ?? null,
    onTemplate: (next) => void handleTemplate(next, true),
  })
  // The Themes page's picture of this theme, retaken on Save of the home page.
  const thumbnail = useThemeThumbnail({
    themeId: record.id,
    picture: record.thumbnailUrl ?? null,
    onSavedHome: isDesktopHome(loaded, device) && !switching && !templatesDirty,
  })
  const metadata = useCustomizeMetadata(preview, settings.brand, record.id, liquidTheme, loaded)
  useInboxEmbedFor(installedApps) // the canvas draws the Inbox chat button (CanvasInboxLauncher)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `drafts` only holds refs; reloading keys on the theme, template, discard nonce and retry.
  useEffect(() => {
    let active = true
    setLoadFailed(false)
    // Only the first load shows the loading screen; a later switch keeps the page on screen.
    const timer = window.setTimeout(() => active && setLoadFailed(true), LOAD_TIMEOUT_MS)
    const get = (template: TemplateRef['key'] | 'header' | 'footer', suffix = '') =>
      api.themes.templates.get({ themeId: record.id, template, suffix })
    Promise.all([get('header'), get(ref.key, ref.suffix), get('footer'), loadStoreMenus()]).then(
      ([header, main, footer, menus]) => {
        if (!active) return
        window.clearTimeout(timer)
        // A footer saved before Menu blocks gets them from the Navigation setting (not imported).
        const extras = record.imported ? {} : { footerMenus: legacyMenuBlocks(menus) }
        const parts = { header, main, footer }
        const { doc, savedDoc } = loadedDocs(parts, config, record.imported, extras)
        const loadedParts = partsOf(ref, doc)
        drafts.prime(loadedParts, partsOf(ref, savedDoc))
        const changed = drafts.compare(loadedParts).unsaved
        setTemplatesDirty(leftoverDrafts([{ draft: changed }], !loaded, handleDiscard, copy))
        setLoaded({ ref, doc, nonce })
        setSwitching(false)
      },
      () => {
        window.clearTimeout(timer)
        toast.error(messages.themes.failed)
        setSwitching(false)
        if (active) setLoadFailed(true)
      },
    )
    api.themes.templates.list({ themeId: record.id }).then((rows) => active && setAlternates(rows))
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [record.id, ref, nonce, attempt])

  // Drafts live on the server: leaving only loses a write in flight, or unsaved theme settings.
  useLeaveWarning(
    () =>
      !sameThemeSettings(settings, record.settings, installedApps) ||
      importedSettings.dirty ||
      drafts.pending(),
  )

  // Event handlers
  const handleChange = (data: Data) => {
    if (!loaded) return
    const parts = partsOf(loaded.ref, data as unknown as CustomizeDoc)
    // Unsaved means the page differs from what was saved (Shopify): an undo back to it turns
    // Save grey again. A change from what is stored is written as a draft.
    const { stored, unsaved } = drafts.compare(parts)
    if (unsaved !== templatesDirty) setTemplatesDirty(unsaved)
    // A write still waiting is replaced too, or an undo before it fired would write the edit.
    if (stored || drafts.pending()) drafts.schedule(parts)
  }

  const handleCreateFor = (kind: AlternateKind) => {
    setCreatingKind(kind)
    setCreating('open')
  }

  /** A template picked by hand opens its own page; the canvas following a link keeps its page. */
  const handleTemplate = async (next: TemplateRef, fromCanvas = false) => {
    if (!fromCanvas) canvas.reset()
    if (sameRef(next, ref)) return
    setSwitching(true)
    await drafts.flush()
    setRef(next)
  }

  /** Saves the drafts and theme settings; true when it worked. */
  const handleSave = async (): Promise<boolean> => {
    setSaving(true)
    try {
      await drafts.flush()
      const { published } = await codeDrafts.commit()
      if (!sameThemeSettings(settings, record.settings, installedApps)) {
        const next = await api.themes.update({ id: record.id, settings })
        setRecord(next)
        setSettings(next.settings)
      }
      await importedSettings.save()
      drafts.markSaved()
      setTemplatesDirty(false)
      const saved = record.role === 'main' ? copy.savedLive : copy.savedDraft
      toast.success(copy.saved, {
        description: published ? `${saved} ${copy.codePublished(published)}` : saved,
      })
      if (isDesktopHome(loaded, device)) thumbnail.refresh()
      return true
    } catch (err) {
      // A connected setting whose source is gone names itself (see dynamic sources).
      toast.error(isSourceError(err) ? err.message : copy.saveFailed, {
        action: { label: copy.retry, onClick: () => void handleSave() },
      })
      return false
    } finally {
      setSaving(false)
    }
  }

  // A failed discard keeps the edits and lifts the dimmed canvas (it stayed dimmed for good).
  const handleDiscard = async () => {
    setSwitching(true)
    try {
      await drafts.flush()
      await api.themes.templates.discard({ themeId: record.id })
    } catch {
      setSwitching(false)
      toast.error(copy.discardFailed)
      return
    }
    setSettings(record.settings)
    importedSettings.discard()
    setTemplatesDirty(false)
    setNonce((n) => n + 1)
    toast.success(copy.discarded)
  }

  /** A version became the drafts (Version history): load the page again from them. */
  const handleRestored = () => {
    setSwitching(true)
    setNonce((n) => n + 1)
  }

  /** Makes this theme the live one, saving unsaved changes first. */
  const handlePublish = async () => {
    if (dirty && !(await handleSave())) return
    setPublishing(true)
    try {
      setRecord(await api.themes.publish({ id: record.id }))
      toast.success(messages.editor.published)
    } catch {
      toast.error(messages.library.failed)
    } finally {
      setPublishing(false)
    }
  }

  /** The picker renamed, duplicated or deleted an alternate: refresh it, follow the open one. */
  const handleManaged = (change: TemplateChange) => {
    api.themes.templates.list({ themeId: record.id }).then(setAlternates, () => undefined)
    const open = ref.key === change.kind
    if (change.type === 'renamed' && open && ref.suffix === change.from) {
      setRef({ key: change.kind, suffix: change.to })
    } else if (change.type === 'deleted' && open && ref.suffix === change.suffix) {
      setSwitching(true)
      setRef({ key: change.kind, suffix: '' })
    }
  }

  const handleCreate = async (kind: TemplateKind, suffix: string, basedOn: string) => {
    setCreating('busy')
    try {
      await drafts.flush()
      await api.themes.templates.create({ themeId: record.id, template: kind, suffix, basedOn })
      toast.success(messages.createDialog.created)
      setCreating('closed')
      setSwitching(true)
      setRef({ key: kind, suffix })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : messages.createDialog.failed)
      setCreating('open')
    }
  }

  // Render logic
  const settingsDirty = !sameThemeSettings(settings, record.settings, installedApps)
  const dirty = templatesDirty || settingsDirty || importedSettings.dirty || codeDrafts.count > 0
  const mode = settings.darkMode.enabled
    ? (modePick ?? previewDefaultMode(settings.darkMode, deviceDark))
    : 'light'
  const liquidInfo = liquidTheme.info
  const liquidHead = importedSettings.head
  const previewPath = customizePreviewPath(ref.key, ref.suffix, preview.resource) // Preview button
  const sourceScope = scopeFor(ref.key, preview.kind, preview.resourceId)
  // Keep showing the previously loaded template (dimmed via `switching`) while the
  // next one fetches, instead of unmounting the whole editor to a blank "Connecting" screen.
  const doc = loaded?.doc ?? null

  const topBar = (
    <CustomizeTopBar
      name={record.name}
      live={record.role === 'main'}
      dirty={dirty}
      codeDrafts={codeDrafts.count}
      saving={saving}
      publishing={publishing}
      canPublish={canPublish}
      device={device}
      previewHref={previewUrl(origin, record.previewToken, previewPath)}
      codeHref={routes.onlineStore.themeCode(record.id)}
      aiConnected={ai.connected}
      preview={{ mode, darkMode: settings.darkMode.enabled, onMode: setModePick }}
      onDevice={setDevice}
      onDiscard={handleDiscard}
      onSave={handleSave}
      onPublish={() => setConfirmPublish(true)}
      record={record}
      onRecord={setRecord}
      pages={editorPages(alternates)}
      onTemplate={handleTemplate}
      onSettings={setSettings}
      pickers={
        <>
          <TemplatePicker
            themeId={record.id}
            value={ref}
            alternates={alternates}
            loading={switching}
            onChange={handleTemplate}
            onCreate={handleCreateFor}
            onManaged={handleManaged}
          />
          {preview.kind ? (
            <ResourcePicker
              kind={preview.kind}
              value={preview.selected}
              options={preview.options}
              onChange={canvas.pickResource}
            />
          ) : null}
        </>
      }
    />
  )

  const settingsPanel = liquidInfo ? (
    <ImportedThemeSettings
      themeId={record.id}
      info={liquidInfo}
      values={importedSettings.values}
      onChange={importedSettings.onChange}
    />
  ) : (
    <ThemePanel theme={settings} mode={mode} onChange={setSettings} onMode={setModePick} />
  )
  const appsPanel = (
    <AppsPanel
      installed={installedApps}
      theme={settings}
      onChange={setSettings}
      imported={liquidInfo?.appEmbeds}
    />
  )
  const previewResource = preview.kind
    ? { kind: preview.kind, id: preview.resourceId, title: preview.selected?.title ?? null }
    : null

  return (
    <>
      <link rel="stylesheet" href={FONT_SAMPLES} precedence="default" />
      {doc ? (
        <Puck
          key={`${loaded?.ref.key}.${loaded?.ref.suffix}.${loaded?.nonce}`}
          config={config}
          data={doc as unknown as Data}
          metadata={metadata}
          onChange={handleChange}
          onAction={revealInserted}
          onPublish={handleSave}
          iframe={{ enabled: true, waitForStyles: true }}
          dnd={{ behavior: 'auto' }}
          overrides={CUSTOMIZE_OVERRIDES}
        >
          <CustomizeContexts
            settings={settings}
            liquidHead={liquidHead}
            liquidChanges={importedSettings.changes}
            liquidInfo={liquidInfo ?? null}
            liquidFields={liquidTheme.fields}
            mode={mode}
            sourceScope={sourceScope}
            template={loaded?.ref.key ?? ref.key}
            installedApps={installedApps}
          >
            <CustomizeHotkeys />
            <SectionRemovedToast />
            <CustomizeLayout
              topBar={topBar}
              settings={settingsPanel}
              apps={appsPanel}
              pages={
                <PagesPanel
                  themeId={record.id}
                  value={ref}
                  alternates={alternates}
                  onPick={handleTemplate}
                  onCreate={handleCreateFor}
                  onManaged={handleManaged}
                />
              }
              device={device}
              loading={switching}
              store={store}
              templateLabel={templateLabel(ref, messages.templates)}
              template={ref.key}
              previewResource={previewResource}
              aiEnabled={ai.assistant}
              theme={{ name: record.name, live: record.role === 'main' }}
              scriptsFrame={canvas.scriptsFrame}
              versions={{
                theme: { id: record.id, name: record.name, live: record.role === 'main' },
                me: user.name || user.email,
                dirty,
                preview: { origin, token: record.previewToken, path: previewPath },
                onRestored: handleRestored,
              }}
            />
          </CustomizeContexts>
        </Puck>
      ) : (
        <EditorLoading
          storeName={store.name || record.name}
          state={loadFailed ? 'failed' : 'loading'}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      <PublishThemeDialog
        open={confirmPublish}
        name={record.name}
        liveName={liveName}
        domain={store.domain}
        dirty={dirty}
        onOpenChange={setConfirmPublish}
        onConfirm={handlePublish}
      />
      {creating === 'closed' ? null : (
        <CreateTemplateDialog
          current={ref}
          initialKind={creatingKind}
          busy={creating === 'busy'}
          onCancel={() => {
            setCreating('closed')
            setCreatingKind(null)
          }}
          onCreate={handleCreate}
        />
      )}
    </>
  )
}

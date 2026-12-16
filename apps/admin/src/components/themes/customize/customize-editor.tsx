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
import { clearCopiedPages, useCopiedPages } from '@/lib/customize-copy-to-pages'
import { type CustomizeDoc, loadedDocs } from '@/lib/customize-doc'
import {
  FONT_SAMPLES,
  handlePuckAction,
  isDesktopHome,
  isSourceError,
  LOAD_TIMEOUT_MS,
  leftoverDrafts,
  sameRef,
} from '@/lib/customize-editor'
import { CUSTOMIZE_OVERRIDES } from '@/lib/customize-overrides'
import { customizePreviewPath } from '@/lib/customize-preview-path'
import { previewDefaultMode, useDeviceDark } from '@/lib/customize-preview-root'
import { legacyMenuBlocks, loadStoreMenus } from '@/lib/customize-store-menus'
import { useThemePacks } from '@/lib/customize-theme-context'
import { displayThemeName } from '@/lib/customize-theme-name'
import { scopeFor } from '@/lib/dynamic-sources'
import { useInboxEmbedFor } from '@/lib/inbox-embed-store'
import { routes } from '@/lib/routes'
import { useCodeDrafts } from '@/lib/use-code-drafts'
import { useConnection } from '@/lib/use-connection'
import { useCustomizeMetadata } from '@/lib/use-customize-metadata'
import { useCustomizePreview } from '@/lib/use-customize-preview'
import { useImportedThemeSettings } from '@/lib/use-imported-theme-settings'
import { useLeaveWarning } from '@/lib/use-leave-warning'
import { type LiquidEditorInfo, useLiquidTheme } from '@/lib/use-liquid-theme'
import { useOtherSave } from '@/lib/use-other-save'
import { useStoreCanvas } from '@/lib/use-store-canvas'
import { partsOf, useTemplateDrafts } from '@/lib/use-template-drafts'
import { refAfterChange, type TemplateChange } from '@/lib/use-template-manager'
import { useThemeThumbnail } from '@/lib/use-theme-thumbnail'
import type { PreviewDevice } from '../theme-preview'
import { previewUrl, type ThemeItem } from '../theme-types'
import AppsPanel from './apps-panel'
import CustomizeContexts from './customize-contexts'
import CustomizeHotkeys from './customize-hotkeys'
import CustomizeLayout from './customize-layout'
import CustomizeTopBar from './customize-top-bar'
import EditorHistory from './editor-history'
import EditorLoading from './editor-loading'
import EditorNotices from './editor-notices'
import EditorSettingsPanel from './editor-settings-panel'
import PreviewResourceStrip from './preview-resource-strip'
import PublishThemeDialog from './publish-theme-dialog'
import TemplatePicker, { editorPages, type TemplateRef, templateLabel } from './template-picker'
import { useCreateTemplate } from './use-create-template'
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
  /** Unsaved changes on the open page (sections and its own settings). */
  const [changes, setChanges] = useState(0)
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)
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
  const drafts = useTemplateDrafts(record.id, () => {
    // Offline the line under the top bar says it, and the edit is written once back.
    if (navigator.onLine) toast.error(copy.draftFailed)
  })
  const connection = useConnection(drafts.retry)
  const copiedPages = useCopiedPages() // copies on pages that are not open wait for Save too
  const codeDrafts = useCodeDrafts(record.id, record.imported)
  const otherSave = useOtherSave(record.id, record.updatedAt)
  const createTemplate = useCreateTemplate({
    themeId: record.id,
    current: ref,
    alternates,
    messages,
    flush: drafts.flush,
    onCreated: (next) => {
      setSwitching(true)
      setRef(next)
    },
  })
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
    onSavedHome: isDesktopHome(loaded, device) && !switching && changes === 0,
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
        leftoverDrafts([{ draft: changed > 0 }], !loaded, handleDiscard, copy)
        setChanges(changed)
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
      !otherSave.reloading() &&
      (!sameThemeSettings(settings, record.settings, installedApps) ||
        importedSettings.dirty ||
        drafts.pending()),
  )

  // Event handlers
  const handleChange = (data: Data) => {
    if (!loaded) return
    const parts = partsOf(loaded.ref, data as unknown as CustomizeDoc)
    // Unsaved = differs from what was saved (an undo back greys Save); a change is a draft.
    const { stored, unsaved } = drafts.compare(parts)
    if (unsaved !== changes) setChanges(unsaved)
    // A write still waiting is replaced too, or an undo before it fired would write the edit.
    if (stored || drafts.pending()) drafts.schedule(parts)
  }

  /** A template picked by hand opens its own page; the canvas following a link keeps its page. */
  const handleTemplate = async (next: TemplateRef, fromCanvas = false) => {
    if (!fromCanvas) canvas.reset()
    if (sameRef(next, ref)) return
    setSwitching(true)
    // An edit that could not be written would be lost by leaving its page.
    if (await drafts.flush()) setRef(next)
    else setSwitching(false)
  }

  /**
   * Saves the drafts and theme settings; true when it worked. Someone else's save in between asks
   * first (frame 61); `over` is the answer "Keep mine": this editor's whole copy is written. Publishing says so itself: `quiet`.
   */
  const handleSave = async (over = false, quiet = false): Promise<boolean> => {
    setSaving(true)
    try {
      if (!over && (await otherSave.check())) {
        otherSave.setAsking(true)
        return false
      }
      const published = await otherSave.saving(async () => {
        if (over) drafts.rewrite()
        if (!(await drafts.flush())) throw new Error('drafts not written')
        const code = await codeDrafts.commit()
        if (over || !sameThemeSettings(settings, record.settings, installedApps)) {
          const next = await api.themes.update({ id: record.id, settings })
          setRecord(next)
          setSettings(next.settings)
        }
        await importedSettings.save()
        return code.published
      })
      drafts.markSaved()
      setChanges(0)
      clearCopiedPages()
      const saved = record.role === 'main' ? copy.savedLive : copy.savedDraft
      const description = published ? `${saved} ${copy.codePublished(published)}` : saved
      if (!quiet) toast.success(copy.saved, { description })
      if (isDesktopHome(loaded, device)) thumbnail.refresh()
      return true
    } catch (err) {
      // A connected setting whose source is gone names itself (see dynamic sources).
      // A failed save stays until closed or retried (frame 35).
      toast.error(isSourceError(err) ? err.message : copy.saveFailed, {
        duration: Number.POSITIVE_INFINITY,
        action: { label: copy.retry, onClick: () => void handleSave(over) },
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
    setChanges(0)
    clearCopiedPages()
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
    if (dirty && !(await handleSave(false, true))) return
    setPublishing(true)
    try {
      setRecord(await api.themes.publish({ id: record.id }))
      toast.success(messages.page.published(displayThemeName(record.name)), {
        action: { label: messages.page.viewStore, onClick: () => window.open(origin, '_blank') },
      })
    } catch {
      toast.error(messages.library.failed)
    } finally {
      setPublishing(false)
    }
  }

  /** The picker renamed, duplicated or deleted an alternate: refresh it, follow the open one. */
  const handleManaged = (change: TemplateChange) => {
    api.themes.templates.list({ themeId: record.id }).then(setAlternates, () => undefined)
    const next = refAfterChange(ref, change)
    if (change.type === 'deleted' && next) setSwitching(true)
    if (next) setRef(next)
  }

  // Render logic
  const settingsDirty = !sameThemeSettings(settings, record.settings, installedApps)
  const pageDirty = changes + copiedPages > 0
  const dirty = pageDirty || settingsDirty || importedSettings.dirty || codeDrafts.count > 0
  const mode = settings.darkMode.enabled
    ? (modePick ?? previewDefaultMode(settings.darkMode, deviceDark))
    : 'light'
  const liquidInfo = liquidTheme.info
  const liquidHead = importedSettings.head
  const previewPath = customizePreviewPath(ref.key, ref.suffix, preview.resource) // Preview button
  const sourceScope = scopeFor(ref.key, preview.kind, preview.resourceId)
  // The last template stays (dimmed) while the next fetches, not a blank "Connecting" screen.
  const doc = loaded?.doc ?? null

  const topBar = (
    <>
      <CustomizeTopBar
        live={record.role === 'main'}
        dirty={dirty}
        codeDrafts={codeDrafts.count}
        saving={saving}
        offline={connection === 'offline'}
        publishing={publishing}
        canPublish={canPublish}
        device={device}
        previewHref={previewUrl(origin, record.previewToken, previewPath)}
        codeHref={routes.onlineStore.themeCode(record.id)}
        aiConnected={ai.connected}
        preview={{ mode, darkMode: settings.darkMode.enabled, onMode: setModePick }}
        onDevice={setDevice}
        onDiscard={handleDiscard}
        onSave={() => handleSave()}
        onPublish={() => setConfirmPublish(true)}
        record={record}
        onRecord={setRecord}
        pages={editorPages(alternates)}
        onTemplate={handleTemplate}
        onSettings={setSettings}
        pickers={
          <TemplatePicker
            themeId={record.id}
            value={ref}
            alternates={alternates}
            loading={switching}
            onChange={handleTemplate}
            onCreate={createTemplate.open}
            onManaged={handleManaged}
          />
        }
      />
      <EditorNotices
        connection={connection}
        other={otherSave.other}
        me={user.name || user.email}
        changes={changes + Number(settingsDirty || importedSettings.dirty)}
        asking={otherSave.asking}
        onAsking={otherSave.setAsking}
        onKeepMine={() => handleSave(true)}
        onReload={otherSave.reload}
      />
    </>
  )

  const settingsPanel = (
    <EditorSettingsPanel
      themeId={record.id}
      info={liquidInfo}
      imported={importedSettings}
      settings={settings}
      mode={mode}
      onChange={setSettings}
      onMode={setModePick}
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
          onAction={handlePuckAction}
          onPublish={() => handleSave()}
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
            page={loaded?.ref ?? ref}
            installedApps={installedApps}
          >
            <CustomizeHotkeys />
            <EditorHistory settings={settings} onRestore={setSettings} />
            <CustomizeLayout
              topBar={topBar}
              settings={settingsPanel}
              apps={
                <AppsPanel
                  installed={installedApps}
                  theme={settings}
                  onChange={setSettings}
                  imported={liquidInfo?.appEmbeds}
                />
              }
              device={device}
              loading={switching}
              store={store}
              templateLabel={templateLabel(ref, messages.templates)}
              template={ref.key}
              previewResource={previewResource}
              previewStrip={
                <PreviewResourceStrip
                  kind={preview.kind}
                  value={preview.selected}
                  onChange={canvas.pickResource}
                />
              }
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
        dirty={dirty}
        onOpenChange={setConfirmPublish}
        onConfirm={handlePublish}
      />
      {createTemplate.dialog}
    </>
  )
}

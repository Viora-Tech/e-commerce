'use client'

import type { Theme } from '@commerce/core/theme'
import type { Editor } from '@commerce/editor-core'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { legacyMenuBlocks, loadStoreMenus } from '@/lib/customize-store-menus'
import { useThemePacks } from '@/lib/customize-theme-context'
import { type ConfigLike, type OwnConfig, ownConfig } from '@/lib/own-editor/config'
import { draftParts, openOwnPage, type PageRef } from '@/lib/own-editor/load'
import { loadFieldManifest } from '@/lib/own-editor/load-manifest'
import { useOwnAutosave } from '@/lib/own-editor/use-own-autosave'
import { useTemplateDrafts } from '@/lib/use-template-drafts'
import EditorLoading from '../customize/editor-loading'
import type { ThemeItem } from '../theme-types'
import OwnEditorBody from './own-editor-body'

type OwnEditorProps = {
  theme: ThemeItem
  origin: string
  canPublish: boolean
  installedApps: string[]
  initial: { template: PageRef['key']; suffix: string; resource: string | null }
  store: { id: string | null; name: string }
  /** The store's AI assistant is set up and this member may use it. */
  aiEnabled: boolean
  /** The member editing (name, else email), for version history. */
  me: string
}

type Loaded = { ref: PageRef; editor: Editor }

/**
 * Online Store › Themes › Customize on our own editor (phase 1, `docs/research/2026-12-own-editor.md`),
 * for a store whose Preferences switch it on. The page (header + template + footer) is one
 * `@commerce/editor-core` editor; edits autosave as drafts like the Puck editor, Save commits
 * them, Publish makes the theme live. Saved theme data is the same as Puck's.
 */
export default function OwnEditor({
  theme,
  origin,
  canPublish,
  installedApps,
  initial,
  store,
  aiEnabled,
  me,
}: OwnEditorProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.bar)
  const themePacks = useThemePacks()
  const [record, setRecord] = useState(theme)
  const [settings, setSettings] = useState<Theme>(theme.settings)
  const [ref, setRef] = useState<PageRef>({ key: initial.template, suffix: initial.suffix })
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [changes, setChanges] = useState(0)
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [config, setConfig] = useState<{ raw: ConfigLike; own: OwnConfig } | null>(null)
  const drafts = useTemplateDrafts(record.id, () => toast.error(copy.draftFailed))
  useOwnAutosave(loaded?.editor ?? null, loaded?.ref ?? ref, drafts, setChanges)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `drafts` only holds refs; a load keys on the theme, page and retry.
  useEffect(() => {
    let active = true
    setFailed(false)
    const get = (template: PageRef['key'] | 'header' | 'footer', suffix = '') =>
      api.themes.templates.get({ themeId: record.id, template, suffix })
    Promise.all([
      get('header'),
      get(ref.key, ref.suffix),
      get('footer'),
      loadStoreMenus(),
      loadFieldManifest(installedApps, themePacks),
    ]).then(
      ([header, main, footer, menus, raw]) => {
        if (!active) return
        const extras = record.imported ? {} : { footerMenus: legacyMenuBlocks(menus) }
        const opened = openOwnPage({ header, main, footer }, raw as never, record.imported, extras)
        setConfig((c) => (c?.raw === raw ? c : { raw, own: ownConfig(raw) }))
        const parts = draftParts(ref, opened.parts)
        drafts.prime(parts as never, draftParts(ref, opened.saved) as never)
        setChanges(drafts.compare(parts as never).unsaved)
        setLoaded({ ref, editor: opened.editor })
      },
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [record.id, ref, attempt])

  // Event handlers
  // `moved`: the open alternate was renamed or deleted, so its drafts are not written again.
  const handlePage = async (next: PageRef, moved = false) => {
    if (next.key === ref.key && next.suffix === ref.suffix) return
    if (moved || (await drafts.flush())) setRef(next)
  }
  const handleSave = async (): Promise<boolean> => {
    setSaving(true)
    try {
      if (!(await drafts.flush())) throw new Error('drafts not written')
      await api.themes.code.publishAll({ themeId: record.id })
      if (settings !== record.settings) {
        const next = await api.themes.update({ id: record.id, settings })
        setRecord(next)
        setSettings(next.settings)
      }
      drafts.markSaved()
      loaded?.editor.markSaved()
      setChanges(0)
      toast.success(copy.savedToast)
      return true
    } catch {
      toast.error(copy.saveFailed)
      return false
    } finally {
      setSaving(false)
    }
  }
  const handlePublish = async () => {
    if (changes > 0 && !(await handleSave())) return
    setPublishing(true)
    try {
      setRecord(await api.themes.publish({ id: record.id }))
      toast.success(copy.published)
    } catch {
      toast.error(copy.publishFailed)
    } finally {
      setPublishing(false)
    }
  }

  // Early returns
  if (!loaded || !config) {
    return (
      <EditorLoading
        storeName={store.name || record.name}
        state={failed ? 'failed' : 'loading'}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    )
  }

  // Render logic
  const settingsDirty = settings !== record.settings
  return (
    <OwnEditorBody
      key={`${loaded.ref.key}.${loaded.ref.suffix}.${attempt}`}
      editor={loaded.editor}
      config={config.own}
      record={record}
      origin={origin}
      page={loaded.ref}
      resource={initial.resource}
      settings={settings}
      onSettings={setSettings}
      changes={changes + Number(settingsDirty)}
      saving={saving}
      publishing={publishing}
      onSave={() => void handleSave()}
      onPublish={canPublish && record.role !== 'main' ? () => void handlePublish() : undefined}
      onPage={(next, moved) => void handlePage(next, moved)}
      onFlush={drafts.flush}
      installedApps={installedApps}
      me={me}
      onReload={() => setAttempt((n) => n + 1)}
      ai={{ storeId: store.id, enabled: aiEnabled }}
    />
  )
}

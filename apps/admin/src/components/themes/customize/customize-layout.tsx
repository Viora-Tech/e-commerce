'use client'

import type { TemplateKey } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { Puck, useGetPuck } from '@puckeditor/core'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'
import { type AskAiRequest, onAskAi } from '@/lib/customize-canvas-events'
import { CHROME_PANEL } from '@/lib/customize-chrome'
import { type CustomizeDoc, MAIN_ZONE, zoneSections } from '@/lib/customize-doc'
import { anchorOf, InsertContext, type InsertRequest } from '@/lib/customize-insert-context'
import {
  PanelOpenerContext,
  PanelSwitcherContext,
  type RailPanel,
  SchemeEditContext,
} from '@/lib/customize-panel'
import { useCustomizePuck } from '@/lib/customize-puck'
import type { ResourceKind } from '@/lib/customize-resource'
import type { EditorKey } from '@/lib/customize-shortcuts'
import { EditorToolsContext, type VersionBatch } from '@/lib/customize-tools'
import { EditorViewContext, useEditorViewState } from '@/lib/customize-view'
import { type CanvasZoom, CanvasZoomContext, DEVICE_PX, fitZoom } from '@/lib/customize-zoom'
import { lastScriptsView, ThemeScriptsViewContext } from '@/lib/theme-scripts-view'
import { useEditorKeys } from '@/lib/use-editor-keys'
import { useReopenSettings } from '@/lib/use-reopen-settings'
import type { PreviewDevice } from '../theme-preview'
import AddSectionAnchored from './add-section-anchored'
import AiPanel from './ai-panel'
import AuditPanel from './audit-panel'
import CustomizeRail from './customize-rail'
import FullViewExit from './full-view-exit'
import HelpPanel from './help-panel'
import MediaPanel from './media-panel'
import PageSettingsPanel from './page-settings-panel'
import PanelTitle from './panel-title'
import PanelToggle from './panel-toggle'
import PhoneBody, { PHONE_CHROME } from './phone-body'
import SectionInspector from './section-inspector'
import SectionUrlSync from './section-url-sync'
import SectionsTree from './sections-tree'
import ShortcutsDialog from './shortcuts-dialog'
import ThemeScriptsFrame from './theme-scripts-frame'
import VersionHistoryPanel from './version-history-panel'
import VersionPreview from './version-preview'

/**
 * Side panels close by narrowing to nothing (the canvas grows into the room, like a drawer)
 * while their content fades and drifts toward the edge, instead of vanishing in one frame.
 * Width is the one layout property animated here: there is no transform that hands the space
 * back to the canvas.
 */
const PANEL_SLIDE =
  'transition-[width] duration-[var(--duration-modal)] ease-drawer motion-reduce:transition-none'
const PANEL_CONTENT =
  'transition-[opacity,transform] duration-[var(--duration-popover)] ease-out motion-reduce:transition-none'
/** The tallest phone screen drawn, in CSS px at 100% (an iPhone's 390 × 844 viewport). */
const PHONE_SCREEN_PX = 844

type CustomizeLayoutProps = {
  topBar: ReactNode
  /** The Theme settings panel (presets and settings groups). */
  settings: ReactNode
  /** The Pages panel: every page and template to jump between (`TemplateList`). */
  pages: ReactNode
  /** The App embeds panel: installed apps' site-wide widgets (`AppsPanel`). */
  apps: ReactNode
  /** Floating controls over the bottom of the canvas. */
  device: PreviewDevice
  loading: boolean
  /** The store, for the left panel's "<Store> · <Template>" heading and the AI panel. */
  store: { id: string | null; name: string; domain: string; logoUrl: string | null }
  /** The open template's name, as the page switcher shows it. */
  templateLabel: string
  /** The open template, for Page settings. */
  template: TemplateKey
  /** The product, collection or page previewed on the canvas, for Page settings. */
  previewResource: { kind: ResourceKind; id: string | null; title: string | null } | null
  /** The AI assistant is on for this store and member (the AI tab can chat). */
  aiEnabled: boolean
  /** The theme being edited, for the AI tab: its name and whether it is live. */
  theme: { name: string; live: boolean }
  /**
   * An imported theme's canvas: the real store page on the store's own address (its JavaScript
   * runs there, never in the admin). Null for our own themes and pages a frame cannot show.
   */
  scriptsFrame?:
    | {
        origin: string
        token: string
        path: string | null
        onNavigate: (path: string) => void
      }
    | null
    | undefined
  /** Version history (Figma 1234:479): the theme, who is editing, and the canvas page. */
  versions: {
    theme: { id: string; name: string; live: boolean }
    me: string
    /** Unsaved changes: only then is there a "Current draft" row. */
    dirty: boolean
    preview: { origin: string; token: string; path: string }
    onRestored: () => void
  }
}

/**
 * Shopify's three panes inside one Puck provider: the panel switcher in the top bar's left side
 * (Sections / Theme settings / App embeds, then ours), the open panel on the left, Puck's
 * preview in the middle, the selected section's settings on the right.
 */
export default function CustomizeLayout({
  topBar,
  settings,
  pages,
  apps,
  device,
  loading,
  store,
  templateLabel,
  template,
  previewResource,
  aiEnabled,
  theme,
  scriptsFrame = null,
  versions,
}: CustomizeLayoutProps) {
  // Hooks
  const [panel, setPanel] = useState<RailPanel>('sections')
  const [aiTarget, setAiTarget] = useState<AskAiRequest | null>(null)
  const view = useEditorViewState()
  const [inserting, setInserting] = useState<InsertRequest | null>(null)
  const [shortcuts, setShortcuts] = useState(false)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [previewing, setPreviewing] = useState<VersionBatch | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  // The colour scheme open in the right panel, and that panel's box Theme settings draws into.
  const [editingScheme, setEditingScheme] = useState<string | null>(null)
  const [schemeSlot, setSchemeSlot] = useState<HTMLDivElement | null>(null)
  const reducedMotion = useReducedMotion()
  const panels = useCopy(customizeContent.panels)
  const [zoomMode, setZoomMode] = useState<CanvasZoom>('fit')
  // The real store page is the canvas by default; the ⋯ menu can go back to the drawn one.
  const [scripts, setScriptsState] = useState(lastScriptsView.on)
  const [inspector, setInspectorState] = useState(lastScriptsView.inspector)
  const scriptsCopy = useCopy(themeEditorAppsContent)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  // Only whether something is selected: the whole item changes on every keystroke.
  const hasSelection = useCustomizePuck((s) => s.selectedItem !== null)
  // Picking a section closes the open scheme: its settings take the right panel.
  useEffect(() => {
    if (hasSelection) setEditingScheme(null)
  }, [hasSelection])
  // A pick opens the settings panel again after it was closed (Shopify).
  useReopenSettings(view.right, () => view.setRight(true))
  const getPuck = useGetPuck()
  // Called later, on a key press, so it can use the handler declared below.
  useEditorKeys((key, e) => handleKey(key, e))
  // The canvas area's inner size: Fit scales the page into its width, and the frame fills
  // its height.
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!stage) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setRoom((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])
  // The canvas toolbar's Ask AI: the AI panel opens, aimed at that block.
  useEffect(
    () =>
      onAskAi((request) => {
        setAiTarget(request)
        setPanel('ai')
        view.setLeft(true)
      }),
    [view],
  )
  // `?panel=apps` (an app's "Switch it on" link) opens Customize on that panel.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('panel')
    if (asked === 'apps' || asked === 'sections' || asked === 'theme') setPanel(asked)
  }, [])
  // Full view shows the page as shoppers get it: Puck's interactive mode, where a click works
  // like on the live store. Leaving it goes back to editing.
  useEffect(() => {
    const previewMode = view.full ? 'interactive' : 'edit'
    if (getPuck().appState.ui.previewMode !== previewMode)
      dispatch({ type: 'setUi', ui: { previewMode } })
  }, [dispatch, getPuck, view.full])

  // Event handlers
  const setScripts = (on: boolean) => {
    lastScriptsView.on = on
    setScriptsState(on)
  }
  const setInspector = (on: boolean) => {
    lastScriptsView.inspector = on
    setInspectorState(on)
  }
  /** A switcher button opens the left panel if it was hidden. */
  const openPanel = (next: RailPanel) => {
    setPanel(next)
    if (!view.left) view.setLeft(true)
  }
  /** `/` opens Add (leaving full view), `?` the shortcuts dialog (`lib/customize-shortcuts.ts`). */
  const handleKey = (key: EditorKey, e: KeyboardEvent) => {
    if (key === 'shortcuts') {
      e.preventDefault()
      setShortcuts((open) => !open)
    } else if (key === 'addSection') {
      e.preventDefault()
      if (view.full) view.setFull(false)
      const rail = document.querySelector('[data-rail-add]')
      if (rail) handleAddFromRail(anchorOf(rail))
    }
  }
  /**
   * The switcher's "+" (and `/`): Layers stays in view and the Add popover opens under the "+",
   * adding at the end of the page (Shopify has no separate Add panel).
   */
  const handleAddFromRail = (anchor: InsertRequest['anchor']) => {
    const data = getPuck().appState.data as unknown as CustomizeDoc
    const count = zoneSections(data, MAIN_ZONE).length
    openPanel('sections')
    setInserting({ zone: MAIN_ZONE, index: count, anchor, side: 'bottom' })
  }

  // Render logic
  // Pages, AI and Theme settings draw their own head (each has its own action).
  const titles: Partial<Record<RailPanel, string>> = {
    apps: panels.apps,
    media: panels.media,
    audit: panels.audit,
    settings: panels.settings,
    help: panels.help,
  }
  const title = titles[panel]
  const content: Record<RailPanel, ReactNode> = {
    ai: (
      <AiPanel
        storeId={store.id}
        enabled={aiEnabled}
        page={templateLabel}
        theme={theme}
        target={aiTarget}
      />
    ),
    pages,
    sections: <SectionsTree templateLabel={templateLabel} />,
    media: <MediaPanel />,
    audit: <AuditPanel onOpenTheme={() => setPanel('theme')} />,
    apps,
    theme: settings,
    help: <HelpPanel />,
    settings: (
      <PageSettingsPanel
        template={template}
        templateLabel={templateLabel}
        domain={store.domain}
        resource={previewResource}
        onOpenTheme={() => setPanel('theme')}
      />
    ),
  }
  const panelContent = content[panel]
  // Shopify's switcher sits in the top bar, which the editor builds: handed over by context.
  const switcher = <CustomizeRail active={panel} onChange={openPanel} onAdd={handleAddFromRail} />

  // Full view at desktop width lays the page out at the window's own width, edge to edge;
  // tablet and phone keep their width, centred.
  const fullBleed = view.full && device === 'desktop' && room.width > 0
  // At Fit, a desktop page also takes any width past its 1440 px, so the canvas fills the space.
  const fills = device === 'desktop' && zoomMode === 'fit' && room.width > DEVICE_PX.desktop
  const devicePx = fullBleed || fills ? room.width : DEVICE_PX[device]
  const fit = fitZoom(devicePx, room.width)
  const zoom = fullBleed ? 1 : zoomMode === 'fit' ? fit : zoomMode
  const zoomState = { zoom, mode: zoomMode, fit, devicePx, setMode: setZoomMode }
  const scriptsView = scriptsFrame
    ? { on: scripts, setOn: setScripts, inspector, setInspector }
    : null
  const storePage = scripts && scriptsFrame ? scriptsFrame : null
  const resize = reducedMotion ? '' : 'duration-200 ease-out'
  const showLeft = view.left && !view.full
  // Nothing picked, nothing to edit: the panel used to sit there saying so and squeeze the
  // preview (audit #128). It slides in when a section is selected.
  // A scheme opened from Theme settings shows while that panel is open and nothing is picked.
  const showScheme = editingScheme !== null && !hasSelection && panel === 'theme' && view.left
  const showRight = !view.full && (versionsOpen || showScheme || (view.right && hasSelection))
  const schemeEdit = {
    editing: showScheme ? editingScheme : null,
    open: (id: string) => {
      dispatch({ type: 'setUi', ui: { itemSelector: null } })
      openPanel('theme')
      setEditingScheme(id)
    },
    close: () => setEditingScheme(null),
    slot: schemeSlot,
  }
  const tools = {
    versionsOpen,
    setVersionsOpen,
    previewing,
    setPreviewing,
    commandOpen,
    setCommandOpen,
    openShortcuts: () => setShortcuts(true),
  }
  // The phone preview sits in a phone body (Figma 1235:311); its rim comes off the screen's
  // height.
  const phone = device === 'mobile' && !view.full
  const screenHeight = phone
    ? `min(${room.height}px - ${PHONE_CHROME}, ${PHONE_SCREEN_PX * zoom}px)`
    : `${room.height}px`
  const canvas = (
    <div
      style={{ width: devicePx * zoom, height: screenHeight }}
      className={cn(
        'shrink-0 overflow-clip bg-card',
        !phone && 'mx-auto',
        // Flush with the bottom of the window like Shopify's: rounded only at the top.
        !fullBleed && !phone && 'rounded-t-[0.625rem] shadow-popover',
        resize && `transition-[width] ${resize}`,
        room.width === 0 && 'invisible',
        loading && 'pointer-events-none opacity-60 transition-opacity duration-200',
      )}
    >
      <div
        style={{
          width: devicePx,
          height: `calc(${screenHeight} / ${zoom})`,
          transform: `scale(${zoom})`,
        }}
        className={cn(
          'relative origin-top-left',
          resize && `transition-[width,transform] ${resize}`,
        )}
      >
        {/* The real store page replaces Puck's drawn canvas (and its per-section renders). */}
        {storePage ? (
          <ThemeScriptsFrame {...storePage} inspector={inspector && !view.full} />
        ) : (
          <Puck.Preview />
        )}
      </div>
    </div>
  )

  return (
    <EditorToolsContext value={tools}>
      <EditorViewContext.Provider value={view}>
        <CanvasZoomContext.Provider value={zoomState}>
          <ThemeScriptsViewContext value={scriptsView}>
            <InsertContext.Provider value={setInserting}>
              <PanelOpenerContext value={openPanel}>
                <SchemeEditContext value={schemeEdit}>
                  <div data-editor-chrome="" className="flex h-svh flex-col bg-sidebar">
                    {view.full ? null : (
                      <PanelSwitcherContext value={switcher}>{topBar}</PanelSwitcherContext>
                    )}
                    <div
                      className={cn('flex min-h-0 flex-1', !view.full && 'border-t border-border')}
                    >
                      <aside
                        inert={!showLeft}
                        aria-hidden={!showLeft}
                        className={cn(
                          CHROME_PANEL,
                          PANEL_SLIDE,
                          showLeft ? 'w-[19rem] border-r border-border' : 'w-0',
                        )}
                      >
                        <div
                          className={cn(
                            'flex min-h-0 w-[19rem] flex-1 flex-col',
                            PANEL_CONTENT,
                            !showLeft && '-translate-x-3 opacity-0',
                          )}
                        >
                          {title ? <PanelTitle title={title} /> : null}
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.div
                              key={panel}
                              initial={reducedMotion ? false : { opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={reducedMotion ? undefined : { opacity: 0 }}
                              transition={{ duration: reducedMotion ? 0 : 0.15, ease: 'easeOut' }}
                              className={cn(
                                'flex min-h-0 flex-1 flex-col',
                                // Pages and AI own their scroll below a fixed head; every other
                                // panel scrolls here.
                                panel === 'pages' || panel === 'ai'
                                  ? 'overflow-hidden'
                                  : 'overflow-y-auto',
                              )}
                            >
                              {panelContent}
                            </motion.div>
                          </AnimatePresence>
                        </div>
                      </aside>
                      <main id="main" className="relative flex min-w-0 flex-1 bg-muted">
                        {/* The page is laid out at the device's real width and scaled (CSS transform) to
                the zoom; the outer box takes the scaled size, so a zoom wider than the space
                scrolls sideways. Inside the canvas everything keeps its own coordinates. */}
                        <div
                          ref={setStage}
                          data-canvas-stage=""
                          className={cn(
                            'flex min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden',
                            // The page runs to the bottom edge (no strip under it); the phone
                            // keeps room round its body.
                            !view.full && (phone ? 'p-3 px-6' : 'px-6 pt-3'),
                          )}
                        >
                          {phone ? <PhoneBody>{canvas}</PhoneBody> : canvas}
                        </div>
                        {view.full ? null : (
                          <>
                            <PanelToggle side="left" />
                            <PanelToggle side="right" />
                          </>
                        )}
                        {storePage && !inspector && !view.full ? (
                          <p
                            role="status"
                            className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-popover px-4 py-2 text-caption text-popover-foreground shadow-popover"
                          >
                            {scriptsCopy.inspectorHint}
                          </p>
                        ) : null}
                        <FullViewExit />
                        {previewing && !view.full ? (
                          <VersionPreview
                            batch={previewing}
                            preview={{ ...versions.preview, themeId: versions.theme.id }}
                            onRestored={versions.onRestored}
                          />
                        ) : null}
                      </main>
                      <aside
                        inert={!showRight}
                        aria-hidden={!showRight}
                        data-inspector=""
                        className={cn(
                          CHROME_PANEL,
                          PANEL_SLIDE,
                          showRight ? 'w-[21.25rem] border-l border-border' : 'w-0',
                        )}
                      >
                        <div
                          className={cn(
                            'flex min-h-0 w-[21.25rem] flex-1 flex-col',
                            PANEL_CONTENT,
                            !showRight && 'translate-x-3 opacity-0',
                          )}
                        >
                          {versionsOpen ? (
                            <VersionHistoryPanel
                              theme={versions.theme}
                              me={versions.me}
                              dirty={versions.dirty}
                              onRestored={versions.onRestored}
                            />
                          ) : showScheme ? (
                            <div ref={setSchemeSlot} className="flex min-h-0 flex-1 flex-col" />
                          ) : (
                            <SectionInspector page={templateLabel} />
                          )}
                        </div>
                      </aside>
                    </div>
                  </div>
                  <AddSectionAnchored request={inserting} onClose={() => setInserting(null)} />
                  <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
                  <SectionUrlSync />
                </SchemeEditContext>
              </PanelOpenerContext>
            </InsertContext.Provider>
          </ThemeScriptsViewContext>
        </CanvasZoomContext.Provider>
      </EditorViewContext.Provider>
    </EditorToolsContext>
  )
}

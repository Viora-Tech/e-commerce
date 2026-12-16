'use client'

import type { Theme } from '@commerce/core/theme'
import {
  AiIcon,
  ChevronLeftIcon,
  FullViewIcon,
  History,
  Monitor,
  Redo,
  Smartphone,
  Tablet,
  Undo,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { SEGMENT_ON } from '@/lib/customize-field-styles'
import { usePanelOpener, usePanelSwitcher } from '@/lib/customize-panel'
import { useCustomizePuck } from '@/lib/customize-puck'
import type { EditorKey } from '@/lib/customize-shortcuts'
import { useEditorTools } from '@/lib/customize-tools'
import { useEditorView } from '@/lib/customize-view'
import { useCanvasZoom } from '@/lib/customize-zoom'
import { routes } from '@/lib/routes'
import { useEditorKeys } from '@/lib/use-editor-keys'
import type { PreviewDevice } from '../theme-preview'
import type { ThemeItem } from '../theme-types'
import CommandBar from './command-bar'
import EditorLeaveDialog from './editor-leave-dialog'
import EditorMoreMenu from './editor-more-menu'
import InspectorToggle from './inspector-toggle'
import SaveSplitButton from './save-split-button'
import SaveStatus from './save-status'
import type { TemplateRef } from './template-picker'
import ThemeNameMenu from './theme-name-menu'
import ZoomMenu from './zoom-menu'

type CustomizeTopBarProps = {
  live: boolean
  dirty: boolean
  /** Imported themes: files saved in Edit code, not published; Save publishes them too. */
  codeDrafts?: number | undefined
  saving: boolean
  /** No connection: saving and publishing wait (frame 91). */
  offline?: boolean | undefined
  publishing: boolean
  canPublish: boolean
  device: PreviewDevice
  /** The storefront preview link for this theme. */
  previewHref: string
  /** This theme's Edit code page, in the ⋯ menu (Figma 699:93894). */
  codeHref: string
  /** Template and resource pickers. */
  pickers: ReactNode
  /** The preview's light or dark look, switched from the ⋯ menu when the theme has a dark mode. */
  preview: { mode: 'light' | 'dark'; darkMode: boolean; onMode: (mode: 'light' | 'dark') => void }
  /** An AI gateway is set up: "AI connected" shows in the ⋯ menu. */
  aiConnected: boolean
  onDevice: (device: PreviewDevice) => void
  onDiscard: () => void | Promise<void>
  /** Saves; resolves true when it worked. */
  onSave: () => Promise<boolean>
  onPublish: () => void
  /** The theme being edited, for the ⋯ menu's foot, Rename and Duplicate. */
  record: ThemeItem
  onRecord: (record: ThemeItem) => void
  /** Every page and template, for the command bar. */
  pages: TemplateRef[]
  onTemplate: (ref: TemplateRef) => void
  /** Theme settings changed from the command bar (an app embed switched). */
  onSettings: (next: Theme) => void
}

const DEVICES = [
  { value: 'desktop', icon: Monitor },
  { value: 'tablet', icon: Tablet },
  { value: 'mobile', icon: Smartphone },
] as const

const ICON_BUTTON =
  'flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none [&_svg]:size-4'

/**
 * Customize's bar, laid out as Shopify's (Figma "Editor sidebars · Shopify copy", frame 10): the
 * back arrow and the panel switcher (Sections, Theme settings, App embeds, then ours) on the left;
 * the theme's name, a menu (frame 76), with its Live or Draft chip and the page switcher in the centre; the
 * Inspector arrow, the device switch, the zoom readout, undo, redo, the save status (or "Viewing
 * an old version" while Version history shows one), ⋯ and "Save | ▾" on the right. Save waits for
 * a change; on a draft theme the ▾ holds Publish, which saves first. On the live theme saving is
 * going live. Preview, full view, light/dark preview, the store-page canvas and Audit are in ⋯;
 * Save and preview and Discard are in the Save ▾. Leaving by a link with unsaved changes asks first.
 */
export default function CustomizeTopBar({
  live,
  dirty,
  codeDrafts = 0,
  saving,
  offline = false,
  publishing,
  canPublish,
  device,
  previewHref,
  codeHref,
  pickers,
  preview,
  aiConnected,
  onDevice,
  onDiscard,
  onSave,
  onPublish,
  record,
  onRecord,
  pages,
  onTemplate,
  onSettings,
}: CustomizeTopBarProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const editor = useCopy(themesContent.editor)
  const devices = useCopy(themesContent.preview.devices)
  const versionsCopy = useCopy(customizeToolsContent.versions)
  const history = useCustomizePuck((s) => s.history)
  const tools = useEditorTools()
  const switcher = usePanelSwitcher()
  const openPanel = usePanelOpener()
  const rail = useCopy(customizeContent.rail)
  const viewCopy = useCopy(customizeContent.view)
  const view = useEditorView()
  const { setWidth } = useCanvasZoom()
  // ⌘/Ctrl + S saves (on the live theme that is Publish); ⌘/Ctrl + K opens the command bar;
  // 1, 2, 3 switch the device.
  useEditorKeys((key: EditorKey, e: KeyboardEvent) => {
    if (key === 'commandBar') {
      e.preventDefault()
      tools.setCommandOpen(!tools.commandOpen)
    } else if (key === 'save') {
      e.preventDefault()
      if (dirty && !saving && !publishing && !offline) void onSave()
    } else if (key === 'desktop' || key === 'tablet' || key === 'mobile') {
      handleDevice(key)
    }
  })

  // Event handlers
  /** The switch goes to the device's own width, dropping one picked from the width menu. */
  const handleDevice = (next: PreviewDevice) => {
    setWidth(null)
    onDevice(next)
  }

  // Render logic
  return (
    <header className="grid h-14 shrink-0 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-3 bg-card px-3">
      <div className="flex min-w-0 items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className={cn(ICON_BUTTON, 'shrink-0')}
          aria-label={editor.back}
          title={editor.back}
          nativeButton={false}
          render={<Link href={routes.onlineStore.themes()} />}
        >
          <ChevronLeftIcon aria-hidden weight="regular" />
        </Button>
        {switcher ? (
          <>
            <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />
            {switcher}
          </>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <ThemeNameMenu
            record={record}
            previewHref={previewHref}
            codeHref={codeHref}
            onRecord={onRecord}
          />
          {/* No room for the chip on a narrow window (frame 81). */}
          <span className="flex shrink-0 max-lg:hidden">
            <StatusChip tone={live ? 'success' : 'neutral'}>
              {live ? editor.live : editor.draft}
            </StatusChip>
          </span>
        </div>
        {pickers}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-1">
        <InspectorToggle className={ICON_BUTTON} />
        <fieldset
          aria-label={copy.device}
          className="m-0 flex min-w-0 items-center gap-0.5 rounded-[0.625rem] bg-muted p-[0.1875rem]"
        >
          {DEVICES.map(({ value, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => handleDevice(value)}
              aria-label={devices[value]}
              aria-pressed={device === value}
              title={devices[value]}
              className={cn(
                ICON_BUTTON,
                'h-[1.625rem] w-8 rounded-md',
                device === value && SEGMENT_ON,
              )}
            >
              <Icon aria-hidden weight="regular" />
            </button>
          ))}
        </fieldset>
        <ZoomMenu onDevice={onDevice} />
        {/* Full view (frame 40): hides both panels; the \\ key and the ⋯ menu do the same. */}
        <button
          type="button"
          onClick={() => view.setFull(true)}
          aria-label={viewCopy.fullView}
          title={viewCopy.fullViewHint('\\')}
          className={cn(ICON_BUTTON, 'max-lg:hidden')}
        >
          <FullViewIcon aria-hidden weight="regular" />
        </button>
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />
        <button
          type="button"
          onClick={history.back}
          disabled={!history.hasPast}
          aria-label={copy.undo}
          title={copy.undo}
          className={ICON_BUTTON}
        >
          <Undo aria-hidden weight="regular" />
        </button>
        <button
          type="button"
          onClick={history.forward}
          disabled={!history.hasFuture}
          aria-label={copy.redo}
          title={copy.redo}
          className={ICON_BUTTON}
        >
          <Redo aria-hidden weight="regular" />
        </button>
        {tools.previewing ? (
          <button
            type="button"
            onClick={() => tools.setPreviewing(null)}
            className="flex items-center gap-1.5 rounded-md px-1 text-caption whitespace-nowrap text-link hover:underline"
          >
            <History aria-hidden className="size-4" />
            {versionsCopy.viewingOld}
          </button>
        ) : (
          <SaveStatus dirty={dirty} saving={saving} />
        )}
        {/* Build with AI left the rail (owner, 14 Dec): one small button opens its panel. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openPanel('ai')}
          aria-label={rail.ai}
          title={rail.ai}
          className="rounded-lg"
        >
          <AiIcon aria-hidden weight="regular" />
          {copy.ai}
        </Button>
        <EditorMoreMenu
          record={record}
          codeHref={codeHref}
          previewHref={previewHref}
          aiConnected={aiConnected}
          preview={preview}
          onRecord={onRecord}
        />
        <SaveSplitButton
          live={live}
          dirty={dirty}
          saving={saving}
          offline={offline}
          publishing={publishing}
          canPublish={canPublish}
          codeDrafts={codeDrafts}
          previewHref={previewHref}
          onSave={onSave}
          onPublish={onPublish}
          onDiscard={onDiscard}
        />
      </div>
      <EditorLeaveDialog dirty={dirty} live={live} onSave={onSave} onDiscard={onDiscard} />
      <CommandBar
        pages={pages}
        onTemplate={onTemplate}
        onSettings={onSettings}
        onDevice={onDevice}
        onSave={onSave}
        onPublish={onPublish}
        previewHref={previewHref}
        dirty={dirty && !offline}
        live={live}
        canPublish={canPublish && !offline}
      />
    </header>
  )
}

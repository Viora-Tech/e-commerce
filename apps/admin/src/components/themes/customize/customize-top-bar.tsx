'use client'

import type { Theme } from '@commerce/core/theme'
import {
  ChevronLeftIcon,
  Globe,
  History,
  Monitor,
  Redo,
  Save,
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
import { useCustomizePuck } from '@/lib/customize-puck'
import type { EditorKey } from '@/lib/customize-shortcuts'
import { displayThemeName } from '@/lib/customize-theme-name'
import { useEditorTools } from '@/lib/customize-tools'
import { routes } from '@/lib/routes'
import { useEditorKeys } from '@/lib/use-editor-keys'
import type { PreviewDevice } from '../theme-preview'
import type { ThemeItem } from '../theme-types'
import CommandBar from './command-bar'
import EditorMoreMenu from './editor-more-menu'
import InspectorToggle from './inspector-toggle'
import SaveStatus from './save-status'
import type { TemplateRef } from './template-picker'
import ZoomMenu from './zoom-menu'

type CustomizeTopBarProps = {
  name: string
  live: boolean
  dirty: boolean
  /** Imported themes: files saved in Edit code, not published; Save publishes them too. */
  codeDrafts?: number | undefined
  saving: boolean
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
  onDiscard: () => void
  onSave: () => void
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
 * Customize's bar (Figma 682:82056): an icon-only back chevron, the theme name and its Live or
 * Draft chip on the left; the page switcher, the device switch and the "1440 PX · 76%" zoom
 * readout in the centre; undo, redo, the save status (or "Viewing an old version" while Version
 * history shows one), Save or Publish and ⋯ on the right; Preview is in ⋯ (Figma 1232:354). The Inspector arrow sits before undo while the canvas is the real store page. Everything else (full view, light/dark preview, the store-page canvas, Audit, App embeds) is in
 * the ⋯ menu. On a draft theme Save (outline, only with changes) keeps the changes and Publish
 * (the key button) makes the theme live, saving first. On the live theme saving is publishing.
 */
export default function CustomizeTopBar({
  name,
  live,
  dirty,
  codeDrafts = 0,
  saving,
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
  // ⌘/Ctrl + S saves (on the live theme that is Publish); ⌘/Ctrl + K opens the command bar;
  // 1, 2, 3 switch the device.
  useEditorKeys((key: EditorKey, e: KeyboardEvent) => {
    if (key === 'commandBar') {
      e.preventDefault()
      tools.setCommandOpen(!tools.commandOpen)
    } else if (key === 'save') {
      e.preventDefault()
      if (dirty && !saving && !publishing) onSave()
    } else if (key === 'desktop' || key === 'tablet' || key === 'mobile') {
      onDevice(key)
    }
  })

  // Render logic
  return (
    <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-card px-4">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 rounded-lg"
          aria-label={editor.back}
          title={editor.back}
          nativeButton={false}
          render={<Link href={routes.onlineStore.themes()} />}
        >
          <ChevronLeftIcon aria-hidden weight="regular" className="size-4" />
        </Button>
        <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-sm leading-5 font-semibold text-foreground normal-case">
            {displayThemeName(name)}
          </h1>
          <StatusChip tone={live ? 'success' : 'neutral'}>
            {live ? editor.live : editor.draft}
          </StatusChip>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {pickers}
        <fieldset
          aria-label={copy.device}
          className="m-0 flex min-w-0 items-center gap-0.5 rounded-[0.625rem] bg-muted p-[0.1875rem]"
        >
          {DEVICES.map(({ value, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => onDevice(value)}
              aria-label={devices[value]}
              aria-pressed={device === value}
              title={devices[value]}
              className={cn(
                ICON_BUTTON,
                // Figma 369:4820: 36×30, 8px radius, an 18px glyph; the chosen one raised on a card.
                'h-[1.875rem] w-9 rounded-lg [&_svg]:size-[1.125rem]',
                device === value && SEGMENT_ON,
              )}
            >
              <Icon aria-hidden weight="regular" />
            </button>
          ))}
        </fieldset>
        <ZoomMenu />
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2">
        <InspectorToggle className={ICON_BUTTON} />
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
        {!live && dirty ? (
          <Button
            loading={saving && !publishing}
            variant="outline"
            onClick={onSave}
            disabled={saving || publishing}
            title={codeDrafts ? copy.codeDrafts(codeDrafts) : undefined}
          >
            <Save aria-hidden="true" />
            {copy.save}
          </Button>
        ) : null}
        {live ? (
          // On the live theme saving is going live: one Save, named as such, like Shopify's.
          <Button
            loading={saving}
            onClick={onSave}
            disabled={!dirty || saving}
            title={codeDrafts ? copy.codeDrafts(codeDrafts) : copy.saveLiveHint}
          >
            <Save aria-hidden="true" />
            {copy.save}
          </Button>
        ) : canPublish ? (
          <Button loading={publishing} onClick={onPublish} disabled={saving || publishing}>
            <Globe aria-hidden="true" />
            {copy.publish}
          </Button>
        ) : null}
        <EditorMoreMenu
          record={record}
          dirty={dirty}
          saving={saving}
          codeHref={codeHref}
          previewHref={previewHref}
          aiConnected={aiConnected}
          preview={preview}
          onDiscard={onDiscard}
          onRecord={onRecord}
        />
      </div>
      <CommandBar
        pages={pages}
        onTemplate={onTemplate}
        onSettings={onSettings}
        onDevice={onDevice}
        onSave={onSave}
        onPublish={onPublish}
        previewHref={previewHref}
        dirty={dirty}
        live={live}
        canPublish={canPublish}
      />
    </header>
  )
}

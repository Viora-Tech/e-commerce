'use client'

import {
  Braces,
  Copy,
  ExternalLink,
  HelpCircle,
  History,
  InfoIcon,
  MoreHorizontal,
  Pencil,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { usePanelOpener } from '@/lib/customize-panel'
import { displayThemeName } from '@/lib/customize-theme-name'
import { useEditorTools } from '@/lib/customize-tools'
import { useEditorView } from '@/lib/customize-view'
import { formatWhen } from '@/lib/format-date'
import { useThemeScriptsView } from '@/lib/theme-scripts-view'
import type { ThemeItem } from '../theme-types'
import AuditMenuItem from './audit-menu-item'
import { EDITOR_HELP_URL } from './customize-rail'

type EditorMoreMenuProps = {
  /** The theme being edited: its name, Live or not and last save show at the foot. */
  record: ThemeItem
  dirty: boolean
  saving: boolean
  /** This theme's Edit code page (Figma 699:93894). */
  codeHref: string
  /** The storefront preview of this page ("Preview in new tab"). */
  previewHref: string
  /** An AI gateway is set up: "AI connected" shows at the foot of the menu. */
  aiConnected: boolean
  /** The preview's light or dark look; the switch shows only when the theme has a dark mode. */
  preview: { mode: 'light' | 'dark'; darkMode: boolean; onMode: (mode: 'light' | 'dark') => void }
  onDiscard: () => void
  /** The theme was renamed here. */
  onRecord: (record: ThemeItem) => void
}

const ICON = 'size-4 text-muted-foreground'

/**
 * The top bar's ⋯ menu (Figma 1232:354): Audit with its count, Version history, Keyboard
 * shortcuts and Preview in new tab; then Edit code, Full view, Discard and "More" (Rename and
 * Duplicate theme, the real-page canvas, light/dark preview, Help), so the menu fits a laptop
 * window; the theme's name with Live and when it was last saved at the foot.
 */
export default function EditorMoreMenu({
  record,
  dirty,
  saving,
  codeHref,
  previewHref,
  aiConnected,
  preview,
  onDiscard,
  onRecord,
}: EditorMoreMenuProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const menu = useCopy(customizeToolsContent.menu)
  const renameCopy = useCopy(themesContent.renameDialog)
  const viewCopy = useCopy(customizeContent.view)
  const scriptsCopy = useCopy(themeEditorAppsContent)
  const openPanel = usePanelOpener()
  const tools = useEditorTools()
  const view = useEditorView()
  const scripts = useThemeScriptsView()
  const [renaming, setRenaming] = useState(false)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleRename = async (name: string) => {
    setBusy(true)
    try {
      onRecord(await api.themes.rename({ id: record.id, name }))
      setRenaming(false)
      toast.success(menu.renamed)
    } catch {
      toast.error(menu.renameFailed)
    } finally {
      setBusy(false)
    }
  }
  const handleDuplicate = async () => {
    try {
      const copied = await api.themes.duplicate({ id: record.id })
      toast.success(menu.duplicated(displayThemeName(copied.name)))
    } catch {
      toast.error(menu.duplicateFailed)
    }
  }

  // Render logic
  const nextMode = preview.mode === 'light' ? 'dark' : 'light'
  const live = record.role === 'main'

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="rounded-lg"
              aria-label={copy.more}
              title={copy.more}
            >
              <MoreHorizontal aria-hidden className="size-4" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-60">
          <AuditMenuItem onSelect={() => openPanel('audit')} />
          <DropdownMenuItem onClick={() => tools.setVersionsOpen(true)}>
            <History aria-hidden className={ICON} />
            {copy.versions}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={tools.openShortcuts}>
            <HelpCircle aria-hidden className={ICON} />
            {menu.shortcuts}
            <DropdownMenuShortcut>?</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={previewHref} target="_blank" rel="noreferrer" />}>
            <ExternalLink aria-hidden className={ICON} />
            {menu.previewTab}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link href={codeHref} />}>
            <Braces aria-hidden className={ICON} />
            {copy.editCode}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => view.setFull(true)}>
            {viewCopy.fullView}
            <DropdownMenuShortcut>\</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!dirty || saving} onClick={onDiscard}>
            {copy.discard}
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{menu.moreItems}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-52">
              <DropdownMenuItem onClick={() => setRenaming(true)}>
                <Pencil aria-hidden className={ICON} />
                {menu.rename}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleDuplicate()}>
                <Copy aria-hidden className={ICON} />
                {menu.duplicate}
              </DropdownMenuItem>
              {scripts || preview.darkMode ? <DropdownMenuSeparator /> : null}
              {scripts ? (
                <DropdownMenuCheckboxItem
                  checked={scripts.on}
                  onCheckedChange={(on) => scripts.setOn(on)}
                  title={scriptsCopy.scriptsOn}
                >
                  {scriptsCopy.scripts}
                </DropdownMenuCheckboxItem>
              ) : null}
              {preview.darkMode ? (
                <DropdownMenuItem onClick={() => preview.onMode(nextMode)}>
                  {nextMode === 'dark' ? copy.previewDark : copy.previewLight}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                render={<a href={EDITOR_HELP_URL} target="_blank" rel="noreferrer" />}
              >
                <InfoIcon aria-hidden className={ICON} />
                {menu.help}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
              <span className="truncate text-xs font-medium text-foreground">
                {displayThemeName(record.name)}
              </span>
              <span className="text-xs text-muted-foreground">
                {menu.status(live, formatWhen(record.updatedAt).toLowerCase())}
              </span>
              {aiConnected ? (
                <span className="text-xs text-muted-foreground">{copy.aiConnected}</span>
              ) : null}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <NameDialog
        open={renaming}
        key={record.name}
        title={renameCopy.title}
        label={renameCopy.name}
        submitLabel={renameCopy.confirm}
        cancelLabel={renameCopy.cancel}
        initialName={record.name}
        maxLength={50}
        isValid={(name) => name !== record.name}
        busy={busy}
        onCancel={() => setRenaming(false)}
        onSubmit={(name) => handleRename(name)}
      />
    </>
  )
}

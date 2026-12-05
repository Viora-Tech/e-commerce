'use client'

import { MoreHorizontal } from '@commerce/ui/icons'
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
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import Link from 'next/link'
import { customizeContent } from '@/data/customize'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'
import { usePanelOpener } from '@/lib/customize-panel'
import { useEditorView } from '@/lib/customize-view'
import { useThemeScriptsView } from '@/lib/theme-scripts-view'
import AuditMenuItem from './audit-menu-item'

type EditorMoreMenuProps = {
  dirty: boolean
  saving: boolean
  /** This theme's Edit code page (Figma 699:93894). */
  codeHref: string
  /** An AI gateway is set up: "AI connected" shows at the foot of the menu. */
  aiConnected: boolean
  /** The preview's light or dark look; the switch shows only when the theme has a dark mode. */
  preview: { mode: 'light' | 'dark'; darkMode: boolean; onMode: (mode: 'light' | 'dark') => void }
  onDiscard: () => void
  onVersions: () => void
}

/**
 * The top bar's ⋯ menu. Figma's bar (682:82056) has no room for the extras the bar used to
 * carry, so they live here: Audit and App embeds (left-panel views with no rail button), full
 * view (its `\` key still works), the imported theme's interactive preview and the light/dark
 * preview switch.
 */
export default function EditorMoreMenu({
  dirty,
  saving,
  codeHref,
  aiConnected,
  preview,
  onDiscard,
  onVersions,
}: EditorMoreMenuProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const viewCopy = useCopy(customizeContent.view)
  const scriptsCopy = useCopy(themeEditorAppsContent)
  const openPanel = usePanelOpener()
  const view = useEditorView()
  const scripts = useThemeScriptsView()

  // Render logic
  const nextMode = preview.mode === 'light' ? 'dark' : 'light'

  return (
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
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem onClick={onVersions}>{copy.versions}</DropdownMenuItem>
        <DropdownMenuItem render={<Link href={codeHref} />}>{copy.editCode}</DropdownMenuItem>
        <DropdownMenuItem disabled={!dirty || saving} onClick={onDiscard}>
          {copy.discard}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <AuditMenuItem onSelect={() => openPanel('audit')} />
        <DropdownMenuItem onClick={() => openPanel('apps')}>{copy.appEmbeds}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => view.setFull(true)}>
          {viewCopy.fullView}
          <DropdownMenuShortcut>\</DropdownMenuShortcut>
        </DropdownMenuItem>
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
        {aiConnected ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {copy.aiConnected}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
